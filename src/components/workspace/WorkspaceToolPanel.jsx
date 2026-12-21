import { useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { getTasks, addTask, toggleTask, toggleFocusTask, deleteTask, addTaskFocusSeconds, formatFocusTime, getTodayKey } from '../../lib/tasks';
import { createSnippet, loadNotesState, saveNotesState } from '../../lib/notes';
import CropZoomStage from '../panels/CropZoomStage';
import { TranslatorPanel, QuickToolsPanel, SystemCleanerPanel } from './StudioUtilities';
import Shredder from '../micro/Shredder';
import AppleDropdown from '../common/AppleDropdown';

function resolveFilePath(file) {
  if (!file) return '';
  try {
    if (typeof window.island?.getPathForFile === 'function') {
      const p = window.island.getPathForFile(file);
      if (p) return p;
    }
  } catch {}
  return file.path || '';
}

function sampleElementAmbientColor(el) {
  if (!el) return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 12;
    canvas.height = 12;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(el, 0, 0, 12, 12);
    const data = ctx.getImageData(0, 0, 12, 12).data;
    let r = 0;
    let g = 0;
    let b = 0;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 40) continue;
      const lum = (data[i] + data[i + 1] + data[i + 2]) / 3;
      if (lum < 18) continue;
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
      count += 1;
    }
    if (count === 0) return null;
    r = Math.min(255, Math.round((r / count) * 1.15));
    g = Math.min(255, Math.round((g / count) * 1.15));
    b = Math.min(255, Math.round((b / count) * 1.15));
    return `rgb(${r}, ${g}, ${b})`;
  } catch {
    return null;
  }
}

function drawAmbientMediaFrame(sourceEl, canvasEl, blendAlpha = 1) {
  if (!sourceEl || !canvasEl) return;
  const isVideo = sourceEl.tagName === 'VIDEO';
  if (isVideo && (sourceEl.readyState < 2 || !sourceEl.videoWidth || !sourceEl.videoHeight)) return;
  if (!isVideo && (!sourceEl.complete || !sourceEl.naturalWidth)) return;
  try {
    const ctx = canvasEl.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.globalAlpha = blendAlpha;
    ctx.drawImage(sourceEl, 0, 0, canvasEl.width, canvasEl.height);
    ctx.restore();
  } catch {}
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

function formatMediaTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export default function WorkspaceToolPanel({
  tool, // 'image' | 'media' | 'tasks'
  onBackToChat,
  onSendImageToChat,
  onAskAiPrompt,
}) {
  // --- AI Settings state ---
  const [chatProvider, setChatProvider] = useState(() => localStorage.getItem('island_chat_provider') || 'groq');
  const [groqChatModel, setGroqChatModel] = useState(() => localStorage.getItem('island_groq_chat_model') || 'openai/gpt-oss-120b');
  const [speechLang, setSpeechLang] = useState(() => localStorage.getItem('island_speech_language') || 'en');
  const [kokoroVoice, setKokoroVoice] = useState(() => localStorage.getItem('island_kokoro_voice') || 'af_heart');
  const [voiceEngine, setVoiceEngine] = useState(() => localStorage.getItem('island_voice_engine') || 'kokoro');
  const [voiceOrbMode, setVoiceOrbMode] = useState(() => localStorage.getItem('island_voice_orb_mode') || 'dynamic');

  // --- Image & Media converter + connected Studio state ---
  const fileInputRef = useRef(null);
  const ambientCanvasRef = useRef(null);
  const stageBoxRef = useRef(null);
  const scrubTrackRef = useRef(null);
  const [studioTab, setStudioTab] = useState('convert'); // 'shelf' | 'notes' | 'convert' | 'share' | 'download'
  const [selectedFile, setSelectedFile] = useState(null); // { name, path, previewUrl, mediaKind, size, file }
  const [inspectInfo, setInspectInfo] = useState(null); // { kind, targets }
  const [targetFormat, setTargetFormat] = useState('png');
  const [qualityTier, setQualityTier] = useState('high'); // 'low' | 'med' | 'high'
  const [cropOpen, setCropOpen] = useState(false);
  const [cropRect, setCropRect] = useState(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isTheaterFs, setIsTheaterFs] = useState(false);
  const [playerHudVisible, setPlayerHudVisible] = useState(true);
  const playerHudTimerRef = useRef(null);

  const bumpPlayerHud = () => {
    setPlayerHudVisible(true);
    if (playerHudTimerRef.current) clearTimeout(playerHudTimerRef.current);
    playerHudTimerRef.current = setTimeout(() => {
      setPlayerHudVisible(false);
    }, 2400);
  };

  useEffect(() => () => {
    if (playerHudTimerRef.current) clearTimeout(playerHudTimerRef.current);
  }, []);
  const videoPreviewRef = useRef(null);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [videoMuted, setVideoMuted] = useState(false);
  const [videoVolume, setVideoVolume] = useState(0.9);
  const [videoTime, setVideoTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);
  const [videoDims, setVideoDims] = useState(null);

  // Smooth temporal-blended ambient glow while video is playing (no 250ms onTimeUpdate choppiness)
  useEffect(() => {
    if (!videoPlaying) return undefined;
    let rafId = 0;
    let lastDraw = 0;
    const tick = (now) => {
      if (now - lastDraw >= 45) {
        lastDraw = now;
        drawAmbientMediaFrame(videoPreviewRef.current, ambientCanvasRef.current, 0.14);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [videoPlaying]);

  // Sync video player mute/volume with Windows Master Audio so muted Windows stays muted here
  useEffect(() => {
    window.island?.systemControls?.getStatus?.().then((res) => {
      if (res?.ok) {
        if (typeof res.muted === 'boolean') setVideoMuted(res.muted);
        if (Number.isFinite(res.volume)) setVideoVolume(Math.max(0, Math.min(1, res.volume / 100)));
      }
    }).catch(() => {});
    const unsub = window.island?.on?.('media:volume-changed', (d) => {
      if (typeof d?.muted === 'boolean') setVideoMuted(d.muted);
      if (Number.isFinite(d?.volume)) {
        const nextVol = Math.max(0, Math.min(1, d.volume / 100));
        setVideoVolume(nextVol);
        if (videoPreviewRef.current) videoPreviewRef.current.volume = nextVol;
      }
    });
    return () => unsub?.();
  }, []);
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null); // { ok, outputPath, previewDataUrl, error }

  // Connected Shelf / Notes / Share / Download state
  const [shelfItems, setShelfItems] = useState([]);
  const [notesState, setNotesState] = useState(loadNotesState);
  const [lanShareInfo, setLanShareInfo] = useState(null);
  const [dlUrl, setDlUrl] = useState('');
  const [dlInspect, setDlInspect] = useState(null);
  const [dlStatus, setDlStatus] = useState(null);
  const [dlBusy, setDlBusy] = useState(false);

  // --- Tasks state ---
  const [tasks, setTasks] = useState(getTasks);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [taskFilter, setTaskFilter] = useState('all'); // 'all' | 'open' | 'done'
  const [focusRunning, setFocusRunning] = useState(false);
  const [focusTargetMin, setFocusTargetMin] = useState(0); // 0 = stopwatch, 25/45 = Pomodoro target
  const [pulseDelta, setPulseDelta] = useState(null); // { id, text }
  const shredWrapRef = useRef(null);
  const [shredWidth, setShredWidth] = useState(480);

  const triggerPulse = (text) => {
    setPulseDelta({ id: Date.now(), text });
    setTimeout(() => setPulseDelta(null), 950);
  };

  const focusedTask = tasks.find((t) => t.focused && !t.completed) || null;

  useEffect(() => {
    if (!focusRunning || !focusedTask?.id) return undefined;
    const id = setInterval(() => {
      setTasks(addTaskFocusSeconds(focusedTask.id, 1));
    }, 1000);
    return () => clearInterval(id);
  }, [focusRunning, focusedTask?.id]);

  useEffect(() => {
    if (!focusedTask && focusRunning) setFocusRunning(false);
  }, [focusedTask, focusRunning]);

  useEffect(() => {
    const el = shredWrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const updateWidth = () => {
      const w = Math.floor(el.clientWidth);
      if (w >= 280) setShredWidth(w);
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, [tool]);

  useEffect(() => {
    const syncTasks = () => setTasks(getTasks());
    window.addEventListener('island:tasks-changed', syncTasks);
    window.addEventListener('storage', syncTasks);
    return () => {
      window.removeEventListener('island:tasks-changed', syncTasks);
      window.removeEventListener('storage', syncTasks);
    };
  }, []);

  // Reset file state when switching between image and media tools
  useEffect(() => {
    setSelectedFile((prev) => {
      if (prev?.previewUrl) {
        try { URL.revokeObjectURL(prev.previewUrl); } catch {}
      }
      return null;
    });
    setInspectInfo(null);
    setResult(null);
    setProgress(null);
    setProcessing(false);
    setStudioTab(tool === 'shelf' ? 'shelf' : 'convert');
    setCropOpen(false);
    setCropRect(null);
    setVideoPlaying(false);
    setVideoTime(0);
    setVideoDuration(0);
    setTargetFormat(tool === 'media' ? 'mp4' : 'png');
    const ctx = ambientCanvasRef.current?.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, 64, 36);
  }, [tool]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    const onKey = (e) => {
      if (e.key === 'Escape' && isTheaterFs) {
        setIsTheaterFs(false);
        window.island?.windowControl?.('exit-fullscreen');
      }
    };
    document.addEventListener('fullscreenchange', onFs);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('fullscreenchange', onFs);
      window.removeEventListener('keydown', onKey);
    };
  }, [isTheaterFs]);

  // Sync Shelf + Notes + LAN Share when Studio is active
  useEffect(() => {
    if (tool !== 'image' && tool !== 'media' && tool !== 'shelf') return undefined;
    const loadShelf = () => {
      window.island?.shelf?.list?.().then((items) => {
        if (Array.isArray(items)) setShelfItems(items);
      }).catch(() => {});
    };
    loadShelf();
    window.island?.share?.getLanStatus?.().then((s) => {
      if (s) setLanShareInfo(s);
    }).catch(() => {});
    const offShelf = window.island?.on?.('shelf:changed', loadShelf);
    const offLan = window.island?.on?.('share:lan-status', (s) => setLanShareInfo(s));
    const offDl = window.island?.on?.('download:progress', (p) => setDlStatus(p));
    return () => {
      if (typeof offShelf === 'function') offShelf();
      if (typeof offLan === 'function') offLan();
      if (typeof offDl === 'function') offDl();
    };
  }, [tool]);

  useEffect(() => {
    saveNotesState(notesState);
  }, [notesState]);

  // Listen to converter progress
  useEffect(() => {
    if (!window.island?.on) return undefined;
    const off = window.island.on('convert:progress', (payload) => {
      if (payload && typeof payload.progress === 'number') {
        setProgress(Math.round(payload.progress));
      }
    });
    return () => { if (typeof off === 'function') off(); };
  }, []);

  const handlePickFile = async (file) => {
    if (!file) return;
    const filePath = resolveFilePath(file);
    const isVideo = Boolean(file.type?.startsWith('video/') || /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(file.name));
    const isAudio = Boolean(file.type?.startsWith('audio/') || /\.(mp3|wav|m4a|flac|ogg|aac)$/i.test(file.name));
    const isImage = Boolean(file.type?.startsWith('image/') || /\.(png|jpe?g|webp|avif|gif)$/i.test(file.name));
    const previewUrl = (isImage || isVideo || isAudio) ? URL.createObjectURL(file) : null;
    const mediaKind = isVideo ? 'video' : isAudio ? 'audio' : 'image';

    setSelectedFile((prev) => {
      if (prev?.previewUrl && prev.previewUrl.startsWith('blob:')) {
        try { URL.revokeObjectURL(prev.previewUrl); } catch {}
      }
      return { name: file.name, path: filePath, previewUrl, mediaKind, size: file.size || 0, file };
    });
    setResult(null);
    setProgress(null);
    setCropOpen(false);
    setCropRect(null);
    setVideoPlaying(false);
    setVideoTime(0);
    setVideoDuration(0);
    setTargetFormat(isAudio ? 'mp3' : isVideo ? 'mp4' : 'png');

    if (filePath && window.island?.converter?.inspect) {
      try {
        const info = await window.island.converter.inspect(filePath);
        setInspectInfo(info);
        if (info?.targets?.length) {
          setTargetFormat(info.targets[0]);
        }
      } catch {
        setInspectInfo(null);
      }
    }
  };

  const handleRunConvert = async ({ removeBg = false, saveMode = 'copy' } = {}) => {
    if (!selectedFile?.path || !window.island?.converter?.run) {
      setResult({ ok: false, error: 'File path unavailable — please drop or browse a local file.' });
      return;
    }
    const qualityNum = qualityTier === 'low' ? 60 : qualityTier === 'med' ? 80 : 95;
    setProcessing(true);
    setResult(null);
    setProgress(0);
    try {
      const res = await window.island.converter.run({
        inputPath: selectedFile.path,
        targetFormat: removeBg ? 'png' : targetFormat,
        removeBg,
        quality: qualityNum,
        crop: cropRect || undefined,
        saveMode,
      });
      if (res?.ok) {
        setResult({ ok: true, outputPath: res.outputPath });
      } else {
        setResult({ ok: false, error: res?.error || 'Conversion failed' });
      }
    } catch (err) {
      setResult({ ok: false, error: err?.message || 'Conversion failed' });
    } finally {
      setProcessing(false);
      setProgress(null);
    }
  };

  const completedCount = tasks.filter((t) => t.completed).length;
  const percent = tasks.length > 0 ? Math.round((completedCount / tasks.length) * 100) : 0;

  const title =
    tool === 'image'
      ? 'Image Studio'
      : tool === 'media'
        ? 'Media Lab'
        : tool === 'translate'
          ? 'Live Translator'
          : tool === 'tools'
            ? 'Quick Tools'
            : tool === 'shelf'
              ? 'Shelf & Notes'
              : tool === 'cleaner'
                ? 'System Cleaner'
                : tool === 'settings'
                  ? 'AI Settings'
                  : 'Tasks';

  const subtitle =
    tool === 'image'
      ? 'Remove backgrounds locally, crop, and convert images.'
      : tool === 'media'
        ? 'Preview, convert video/audio locally with FFmpeg, or download media.'
        : tool === 'translate'
          ? 'Translate any language to any language with instant voice playback.'
          : tool === 'tools'
            ? 'Live currency exchange & everyday unit conversions.'
            : tool === 'shelf'
              ? 'Connected clipboard shelf, quick notes, and local LAN share.'
              : tool === 'cleaner'
                ? 'Safe Windows cache & temp cleanup commands with 1-click execution.'
                : tool === 'settings'
                  ? 'Configure your assistant name, provider, model, and speech language.'
                  : 'Synced live with your Island notch checklist.';

  return (
    <div
      className={`ws-tool-panel${tool === 'tasks' ? ' ws-tool-panel--tasks' : ''}${(tool === 'image' || tool === 'media' || tool === 'shelf') ? ' ws-tool-panel--studio' : ''}`}
    >
      {(tool === 'image' || tool === 'media') && (
        <canvas
          ref={ambientCanvasRef}
          width={64}
          height={36}
          className={`ws-studio-ambient-canvas${selectedFile ? ' is-visible' : ''}`}
          aria-hidden="true"
        />
      )}
      <div className="ws-tool-header">
        <div>
          <h2 className="ws-tool-title">{title}</h2>
          <p className="ws-tool-subtitle">{subtitle}</p>
        </div>
      </div>

      {tool === 'translate' ? (
        <TranslatorPanel />
      ) : tool === 'tools' ? (
        <QuickToolsPanel />
      ) : tool === 'cleaner' ? (
        <SystemCleanerPanel />
      ) : tool === 'settings' ? (
        <div className="ws-ai-settings">
          <div className="ws-ai-setting-card">
            <div className="ws-ai-setting-info">
              <span className="ws-ai-setting-label">Assistant Name</span>
              <span className="ws-ai-setting-desc">Shown in the titlebar, sidebar, and placeholder.</span>
            </div>
            <input
              type="text"
              className="ws-tool-input ws-ai-setting-input"
              defaultValue={localStorage.getItem('island_assistant_name') || 'Jarvis'}
              onChange={(e) => {
                const v = e.target.value.trim() || 'Jarvis';
                try {
                  localStorage.setItem('island_assistant_name', v);
                  window.dispatchEvent(new CustomEvent('island:assistant-name-changed', { detail: v }));
                } catch {}
              }}
            />
          </div>

          <div className="ws-ai-setting-card">
            <div className="ws-ai-setting-info">
              <span className="ws-ai-setting-label">Chat Provider</span>
              <span className="ws-ai-setting-desc">Groq is fastest; Gemini supports native vision &amp; search.</span>
            </div>
            <AppleDropdown
              value={chatProvider}
              width={215}
              options={[
                { id: 'groq', label: 'Groq (Fast)' },
                { id: 'gemini', label: 'Gemini' },
                { id: 'ollama', label: 'Ollama (Local, Free)' },
              ]}
              onChange={(val) => {
                setChatProvider(val);
                try { localStorage.setItem('island_chat_provider', val); } catch {}
              }}
            />
          </div>

          <div className="ws-ai-setting-card">
            <div className="ws-ai-setting-info">
              <span className="ws-ai-setting-label">Groq Chat Model</span>
              <span className="ws-ai-setting-desc">120B is smartest; 20B is ultra-fast.</span>
            </div>
            <AppleDropdown
              value={groqChatModel}
              width={215}
              options={[
                { id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B (Smartest)' },
                { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B' },
                { id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B (Fastest)' },
              ]}
              onChange={(val) => {
                setGroqChatModel(val);
                try { localStorage.setItem('island_groq_chat_model', val); } catch {}
              }}
            />
          </div>

          <div className="ws-ai-setting-card">
            <div className="ws-ai-setting-info">
              <span className="ws-ai-setting-label">Speech Language</span>
              <span className="ws-ai-setting-desc">Used for voice input &amp; replies.</span>
            </div>
            <AppleDropdown
              value={speechLang}
              width={215}
              options={[
                { id: 'en', label: 'English' },
                { id: 'hi', label: 'Hindi / Hinglish' },
                { id: 'auto', label: 'Auto Detect' },
              ]}
              onChange={(val) => {
                setSpeechLang(val);
                try { localStorage.setItem('island_speech_language', val); } catch {}
              }}
            />
          </div>

          <div className="ws-ai-setting-card">
            <div className="ws-ai-setting-info">
              <span className="ws-ai-setting-label">Assistant Voice</span>
              <span className="ws-ai-setting-desc">Uses Kokoro Neural TTS locally when installed, with natural browser fallback.</span>
            </div>
            <AppleDropdown
              value={kokoroVoice}
              width={215}
              options={[
                { id: 'af_heart', label: 'Heart (US Female)' },
                { id: 'af_bella', label: 'Bella (US Female)' },
                { id: 'am_adam', label: 'Adam (US Male)' },
                { id: 'am_michael', label: 'Michael (US Male)' },
                { id: 'bf_emma', label: 'Emma (UK Female)' },
                { id: 'bm_george', label: 'George (UK Male)' },
              ]}
              onChange={(val) => {
                setKokoroVoice(val);
                try { localStorage.setItem('island_kokoro_voice', val); } catch {}
              }}
            />
          </div>

          <div className="ws-ai-setting-card">
            <div className="ws-ai-setting-info">
              <span className="ws-ai-setting-label">Voice Engine</span>
              <span className="ws-ai-setting-desc">Kokoro sounds natural locally; Instant Voice responds in ~50ms on CPU.</span>
            </div>
            <AppleDropdown
              value={voiceEngine}
              width={215}
              options={[
                { id: 'kokoro', label: 'Kokoro Neural (Local)' },
                { id: 'browser', label: 'Instant Voice (~50ms)' },
              ]}
              onChange={(val) => {
                setVoiceEngine(val);
                try { localStorage.setItem('island_voice_engine', val); } catch {}
              }}
            />
          </div>

          <div className="ws-ai-setting-card">
            <div className="ws-ai-setting-info">
              <span className="ws-ai-setting-label">Voice Orb Color</span>
              <span className="ws-ai-setting-desc">Default blue when idle; optionally match active song or video color.</span>
            </div>
            <AppleDropdown
              value={voiceOrbMode}
              width={215}
              options={[
                { id: 'dynamic', label: 'Dynamic (Blue / Music)' },
                { id: 'blue', label: 'Always Blue' },
              ]}
              onChange={(val) => {
                setVoiceOrbMode(val);
                try {
                  localStorage.setItem('island_voice_orb_mode', val);
                  window.dispatchEvent(new CustomEvent('island:voice-orb-mode-changed', { detail: val }));
                } catch {}
              }}
            />
          </div>

          <div className="ws-tool-footer-actions">
            <button
              type="button"
              className="ws-tool-secondary-btn"
              onClick={() => window.island?.openSettings?.()}
            >
              Open Full Island Settings
            </button>
          </div>
        </div>
      ) : tool === 'tasks' ? (
        <div className="ws-tasks-desktop-grid">
          {/* Left Column: Composer + Filters + Shredder List */}
          <div className="ws-tasks-col-main">
            <form
              className="ws-tool-tasks-sleek-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (newTaskTitle.trim()) {
                  addTask(newTaskTitle.trim());
                  setNewTaskTitle('');
                  setTasks(getTasks());
                }
              }}
            >
              <input
                type="text"
                className="ws-tool-sleek-input"
                placeholder="Add a new task…"
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
              />
              <button
                type="submit"
                className="ws-tool-plus-btn"
                disabled={!newTaskTitle.trim()}
                aria-label="Add task"
                title="Add task"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round">
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
              </button>
            </form>

            <div className="ws-task-filters" role="tablist" aria-label="Filter tasks">
              {[
                { id: 'all', label: `All (${tasks.length})` },
                { id: 'open', label: `Open (${tasks.length - completedCount})` },
                { id: 'done', label: `Done (${completedCount})` },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={taskFilter === tab.id}
                  className={`ws-task-filter-pill${taskFilter === tab.id ? ' is-active' : ''}`}
                  onClick={() => setTaskFilter(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {(() => {
              const visibleTasks = tasks.filter((t) => {
                if (taskFilter === 'open') return !t.completed;
                if (taskFilter === 'done') return t.completed;
                return true;
              });
              return (
                <div className="ws-tool-shredder-wrap" ref={shredWrapRef}>
                  <Shredder
                    items={visibleTasks}
                    width={shredWidth}
                    height={Math.max(240, visibleTasks.length * 64 + 88)}
                    inset={0}
                    gap={7}
                    fallHeight={70}
                    slitColor="rgba(255, 255, 255, 0.22)"
                    color="#f4f4f6"
                    onTap={(task) => {
                      const willComplete = !task.completed;
                      toggleTask(task.id);
                      setTasks(getTasks());
                      if (willComplete) triggerPulse('+1 done');
                    }}
                    onShred={(item) => {
                      deleteTask(item.id);
                      setTasks(getTasks());
                    }}
                    renderItem={(task) => {
                      const sec = Number(task.focusSeconds) || 0;
                      const subText = task.completed
                        ? sec > 0
                          ? `Completed · ${formatFocusTime(sec)} focused`
                          : 'Completed · Drag down to shred'
                        : task.focused
                          ? sec > 0
                            ? `Focusing · ${formatFocusTime(sec)}`
                            : 'Focused · Ready to start'
                          : sec > 0
                            ? `${formatFocusTime(sec)} focused`
                            : 'Tap to complete · Drag down to shred';
                      return (
                        <div
                          className={`ws-tool-shred-card${task.completed ? ' is-done' : ''}${task.focused && !task.completed ? ' is-focused' : ''}`}
                        >
                          <span className={`ws-tool-shred-icon${task.completed ? ' is-checked' : ''}`}>
                            {task.completed ? (
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                                <polyline points="20 6 9 17 4 12" />
                              </svg>
                            ) : (
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                                <rect x="4" y="4" width="16" height="16" rx="4" />
                              </svg>
                            )}
                          </span>
                          <div className="ws-tool-shred-body">
                            <span className="ws-tool-shred-title">{task.title}</span>
                            <span className="ws-tool-shred-sub">{subText}</span>
                          </div>
                          {!task.completed && (
                            <button
                              type="button"
                              className={`ws-tool-focus-btn${task.focused ? ' is-active' : ''}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                const wasFocused = task.focused;
                                toggleFocusTask(task.id);
                                setTasks(getTasks());
                                if (!wasFocused) {
                                  setFocusRunning(true);
                                  triggerPulse('Focus started');
                                } else {
                                  setFocusRunning(false);
                                }
                              }}
                              title={task.focused ? 'Clear focus' : 'Start focus on this task'}
                            >
                              {task.focused ? (focusRunning ? 'Focusing' : 'Focused') : 'Focus'}
                            </button>
                          )}
                        </div>
                      );
                    }}
                  />
                </div>
              );
            })()}
          </div>

          {/* Right Column: Hero Stats + Live Focus Timer */}
          {(() => {
            const todayKey = getTodayKey();
            const totalFocusSec = tasks.reduce(
              (acc, t) => acc + (t.focusDate === todayKey ? (Number(t.focusSecondsToday) || 0) : 0),
              0
            );
            const activeSec = Number(focusedTask?.focusSeconds) || 0;
            const targetSec = focusTargetMin * 60;
            const displaySec = targetSec > 0 ? Math.max(0, targetSec - (activeSec % Math.max(1, targetSec))) : activeSec;
            const mm = String(Math.floor(displaySec / 60)).padStart(2, '0');
            const ss = String(displaySec % 60).padStart(2, '0');
            return (
              <aside className="ws-tasks-col-side">
                {pulseDelta && (
                  <div key={pulseDelta.id} className="ws-task-float-delta">
                    {pulseDelta.text}
                  </div>
                )}

                <div className="ws-task-hero-card">
                  <div className="ws-task-hero-head">
                    <span className="ws-task-hero-eyebrow">Completion</span>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="ws-task-hero-glyph">
                      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                      <polyline points="22 4 12 14.01 9 11.01" />
                    </svg>
                  </div>
                  <div className="ws-task-hero-main">
                    <svg width="48" height="48" viewBox="0 0 48 48" aria-hidden="true">
                      <circle cx="24" cy="24" r="19" fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="4" />
                      <circle
                        cx="24"
                        cy="24"
                        r="19"
                        fill="none"
                        stroke="var(--qg-accent, #e2e8f0)"
                        strokeWidth="4"
                        strokeLinecap="round"
                        strokeDasharray={2 * Math.PI * 19}
                        strokeDashoffset={2 * Math.PI * 19 - (percent / 100) * 2 * Math.PI * 19}
                        transform="rotate(-90 24 24)"
                        style={{ transition: 'stroke-dashoffset 0.4s cubic-bezier(0.16, 1, 0.3, 1)' }}
                      />
                    </svg>
                    <div>
                      <div className="ws-task-hero-big">{completedCount}<span>/{tasks.length}</span></div>
                      <div className="ws-task-hero-sub">{percent}% completed</div>
                    </div>
                  </div>
                </div>

                <div className={`ws-task-hero-card ws-task-hero-card--focus${focusRunning ? ' is-running' : ''}`}>
                  <div className="ws-task-hero-head">
                    <span className="ws-task-hero-eyebrow">Focus Session</span>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="ws-task-hero-glyph">
                      <circle cx="12" cy="12" r="10" />
                      <polyline points="12 6 12 12 16 14" />
                    </svg>
                  </div>
                  <div className="ws-task-hero-big ws-task-hero-big--mono">
                    {focusedTask ? `${mm}:${ss}` : '00:00'}
                  </div>
                  <div className="ws-task-hero-sub">
                    {focusedTask ? focusedTask.title : 'Tap Focus on any open task'}
                  </div>
                  <div className="ws-task-filters" style={{ marginTop: 2 }}>
                    {[0, 25, 45].map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={`ws-task-filter-pill${focusTargetMin === m ? ' is-active' : ''}`}
                        onClick={() => setFocusTargetMin(m)}
                      >
                        {m === 0 ? 'Free' : `${m}m`}
                      </button>
                    ))}
                  </div>
                  {focusedTask && (
                    <button
                      type="button"
                      className={`ws-task-hero-btn${focusRunning ? ' is-running' : ''}`}
                      onClick={() => setFocusRunning((r) => !r)}
                    >
                      {focusRunning ? 'Pause Focus' : 'Resume Focus'}
                    </button>
                  )}
                </div>

                <div className="ws-task-hero-card">
                  <div className="ws-task-hero-head">
                    <span className="ws-task-hero-eyebrow">Focused Today</span>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="ws-task-hero-glyph">
                      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                    </svg>
                  </div>
                  <div className="ws-task-hero-big">{formatFocusTime(totalFocusSec)}</div>
                  <div className="ws-task-hero-sub">{tasks.length - completedCount} open remaining</div>
                </div>

                {tasks.some((t) => !t.completed) && (
                  <button
                    type="button"
                    className="ws-tool-secondary-btn ws-tasks-ai-btn"
                    onClick={() => {
                      const openList = tasks.filter((t) => !t.completed).map((t) => `- ${t.title}`).join('\n');
                      onAskAiPrompt?.(`Help me prioritize my remaining tasks:\n${openList}`);
                    }}
                  >
                    Ask Jarvis to prioritize open tasks
                  </button>
                )}
              </aside>
            );
          })()}
        </div>
      ) : (() => {
        const videoFormats = ['mp4', 'webm', 'mkv', 'gif'];
        const audioFormats = ['mp3', 'wav', 'm4a', 'flac'];
        const imageFormats = ['png', 'jpg', 'webp', 'avif'];
        const defaultFormats = tool === 'image' ? imageFormats : [...videoFormats, ...audioFormats];
        const qualityNum = qualityTier === 'low' ? 60 : qualityTier === 'med' ? 80 : 95;
        const qualityHint = formatQualityHint(selectedFile?.size, qualityNum);

        const handleScrubPointer = (clientX) => {
          const track = scrubTrackRef.current;
          const v = videoPreviewRef.current;
          if (!track || !v || !videoDuration) return;
          const rect = track.getBoundingClientRect();
          const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
          const next = ratio * videoDuration;
          v.currentTime = next;
          setVideoTime(next);
        };

        return (
          <div
            className="ws-tool-converter"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer?.files?.[0];
              if (f) {
                setStudioTab('convert');
                handlePickFile(f);
              }
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept={tool === 'image' ? 'image/*' : 'video/*,audio/*'}
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  setStudioTab('convert');
                  handlePickFile(f);
                }
                e.target.value = '';
              }}
            />

            {/* Contextual Studio Tabs (distinct per view) */}
            <div className="ws-studio-nav-row">
              <div className="ws-studio-tabs" role="tablist" aria-label="Studio tools">
                {(tool === 'shelf'
                  ? [
                      { id: 'shelf', label: `Shelf (${shelfItems.length})` },
                      { id: 'notes', label: 'Notes' },
                      { id: 'share', label: 'Share' },
                    ]
                  : tool === 'image'
                    ? [
                        { id: 'convert', label: 'Image Studio' },
                        { id: 'shelf', label: `From Shelf (${shelfItems.length})` },
                      ]
                    : [
                        { id: 'convert', label: 'Converter' },
                        { id: 'download', label: 'Download' },
                        { id: 'shelf', label: `From Shelf (${shelfItems.length})` },
                      ]
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={studioTab === tab.id}
                    className={`ws-studio-tab${studioTab === tab.id ? ' is-active' : ''}`}
                    onClick={() => setStudioTab(tab.id)}
                  >
                    {studioTab === tab.id && (
                      <motion.div
                        layoutId="ws-studio-tab-glider"
                        className="ws-studio-tab__glider"
                        transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      />
                    )}
                    <span className="ws-studio-tab__label">{tab.label}</span>
                  </button>
                ))}
              </div>
              {studioTab === 'convert' && selectedFile && (
                <div style={{ display: 'flex', gap: 8 }}>
                  {selectedFile.mediaKind !== 'audio' && (
                    <button
                      type="button"
                      className={`ws-studio-ghost-btn${cropOpen ? ' is-active' : ''}`}
                      onClick={() => setCropOpen((c) => !c)}
                    >
                      {cropOpen ? 'Done Crop' : 'Crop'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="ws-studio-ghost-btn"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Change File
                  </button>
                </div>
              )}
            </div>

            {studioTab === 'shelf' ? (
              <div className="ws-studio-connected-pane">
                <div className="ws-studio-connected-bar">
                  <span className="ws-studio-section-label">Island Shelf Items</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="ws-studio-ghost-btn"
                      onClick={() => window.island?.shelf?.pasteClipboard?.()}
                    >
                      Paste Clipboard
                    </button>
                    <button
                      type="button"
                      className="ws-studio-ghost-btn"
                      onClick={() => window.island?.shelf?.pickFiles?.()}
                    >
                      Add Files
                    </button>
                  </div>
                </div>
                {shelfItems.length === 0 ? (
                  <div className="ws-studio-empty-note">Your Island Shelf is empty. Paste clipboard items or drop files here.</div>
                ) : (
                  <div className="ws-studio-shelf-grid">
                    {shelfItems.map((item) => {
                      const label = item.title || item.fileName || item.text?.slice(0, 60) || 'Clip item';
                      const filePath = item.filePath || item.path || '';
                      const isVid = item.kind === 'video' || /\.(mp4|mov|webm|mkv|avi)$/i.test(filePath);
                      const isAud = item.kind === 'audio' || /\.(mp3|wav|m4a|flac)$/i.test(filePath);
                      return (
                        <div key={item.id} className="ws-studio-shelf-card">
                          <div className="ws-studio-shelf-thumb">
                            {item.previewUrl ? (
                              <img src={item.previewUrl} alt="" />
                            ) : (
                              <span className="ws-studio-shelf-badge">{(item.ext || item.kind || 'FILE').toUpperCase()}</span>
                            )}
                          </div>
                          <div className="ws-tool-file-meta" style={{ flex: 1 }}>
                            <div className="ws-tool-file-name" title={label}>{label}</div>
                            <div className="ws-tool-file-sub">{item.kind || 'file'}{item.ext ? ` · ${item.ext.toUpperCase()}` : ''}</div>
                          </div>
                          <div style={{ display: 'flex', gap: 6 }}>
                            {filePath && (
                              <button
                                type="button"
                                className="ws-tool-primary-btn"
                                style={{ padding: '6px 12px', borderRadius: 999 }}
                                onClick={async () => {
                                  let mediaUrl = item.previewUrl || null;
                                  if ((isVid || isAud) && window.island?.converter?.getMediaBaseUrl) {
                                    try {
                                      const base = await window.island.converter.getMediaBaseUrl();
                                      if (base) mediaUrl = `${base}&path=${encodeURIComponent(filePath)}`;
                                      else mediaUrl = `island-media://local/?path=${encodeURIComponent(filePath)}`;
                                    } catch {
                                      mediaUrl = `island-media://local/?path=${encodeURIComponent(filePath)}`;
                                    }
                                  }
                                  setSelectedFile({
                                    name: label,
                                    path: filePath,
                                    previewUrl: mediaUrl,
                                    mediaKind: isVid ? 'video' : isAud ? 'audio' : 'image',
                                    size: item.sizeBytes || 0,
                                  });
                                  setResult(null);
                                  setProgress(null);
                                  setCropOpen(false);
                                  setCropRect(null);
                                  setVideoPlaying(false);
                                  setVideoTime(0);
                                  setVideoDuration(0);
                                  setTargetFormat(isAud ? 'mp3' : isVid ? 'mp4' : 'png');
                                  setStudioTab('convert');
                                }}
                              >
                                Open
                              </button>
                            )}
                            <button
                              type="button"
                              className="ws-studio-ghost-btn"
                              onClick={() => window.island?.shelf?.copy?.(item.id)}
                            >
                              Copy
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : studioTab === 'notes' ? (
              <div className="ws-studio-connected-pane">
                <textarea
                  className="ws-studio-notes-area"
                  placeholder="Quick notes, commands, or snippets — synced live with Island Notch Notes…"
                  value={notesState.scratchpad}
                  onChange={(e) => setNotesState((prev) => ({ ...prev, scratchpad: e.target.value }))}
                />
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="ws-tool-primary-btn"
                    disabled={!notesState.scratchpad?.trim()}
                    onClick={() => {
                      const snip = createSnippet(notesState.scratchpad);
                      if (snip) setNotesState((prev) => ({ scratchpad: '', snippets: [snip, ...prev.snippets] }));
                    }}
                  >
                    Save Snippet
                  </button>
                  <button
                    type="button"
                    className="ws-studio-ghost-btn"
                    disabled={!notesState.scratchpad?.trim()}
                    onClick={() => navigator.clipboard?.writeText(notesState.scratchpad)}
                  >
                    Copy Note
                  </button>
                </div>
                {notesState.snippets?.length > 0 && (
                  <div className="ws-studio-shelf-grid">
                    {notesState.snippets.map((s) => (
                      <div key={s.id} className="ws-studio-shelf-card">
                        <span className="ws-tool-file-name" style={{ whiteSpace: 'normal', flex: 1 }}>{s.text}</span>
                        <button
                          type="button"
                          className="ws-studio-ghost-btn"
                          onClick={() => navigator.clipboard?.writeText(s.text)}
                        >
                          Copy
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : studioTab === 'share' ? (
              <div className="ws-studio-connected-pane">
                <span className="ws-studio-section-label">LAN File Drop (Same Wi-Fi)</span>
                {!selectedFile?.path ? (
                  <div className="ws-studio-empty-note">Open a file in Convert or Shelf first, then start LAN Share to send it to your phone.</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div className="ws-tool-file-name">Ready to share: {selectedFile.name}</div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="ws-tool-primary-btn"
                        onClick={async () => {
                          const res = await window.island?.share?.startLan?.(selectedFile.path);
                          if (res) setLanShareInfo(res);
                        }}
                      >
                        Start LAN Share
                      </button>
                      {lanShareInfo?.active && (
                        <button
                          type="button"
                          className="ws-studio-ghost-btn"
                          onClick={() => window.island?.share?.stopLan?.()}
                        >
                          Stop
                        </button>
                      )}
                    </div>
                    {lanShareInfo?.url && (
                      <div className="ws-tool-result is-ok">
                        <span>Open on phone: <code>{lanShareInfo.url}</code></span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : studioTab === 'download' ? (
              <div className="ws-studio-connected-pane">
                <span className="ws-studio-section-label">Download Video / Audio URL</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    type="text"
                    className="ws-tool-sleek-input"
                    style={{ flex: 1, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 10, padding: '8px 12px' }}
                    placeholder="Paste YouTube or media link…"
                    value={dlUrl}
                    onChange={(e) => setDlUrl(e.target.value)}
                  />
                  <button
                    type="button"
                    className="ws-studio-ghost-btn"
                    disabled={!dlUrl.trim()}
                    onClick={async () => {
                      const info = await window.island?.downloader?.inspect?.(dlUrl.trim());
                      if (info) setDlInspect(info);
                    }}
                  >
                    Inspect
                  </button>
                  <button
                    type="button"
                    className="ws-tool-primary-btn"
                    disabled={dlBusy || !dlUrl.trim()}
                    onClick={async () => {
                      setDlBusy(true);
                      setDlStatus(null);
                      try {
                        const res = await window.island?.downloader?.start?.({ url: dlUrl.trim(), format: tool === 'media' ? targetFormat : 'mp4' });
                        setDlStatus(res);
                      } finally {
                        setDlBusy(false);
                      }
                    }}
                  >
                    {dlBusy ? 'Downloading…' : 'Download'}
                  </button>
                </div>
                {dlInspect?.title && (
                  <div className="ws-studio-shelf-card">
                    {dlInspect.thumbnail && <img src={dlInspect.thumbnail} alt="" style={{ width: 64, height: 40, borderRadius: 6, objectFit: 'cover' }} />}
                    <div className="ws-tool-file-meta" style={{ flex: 1 }}>
                      <div className="ws-tool-file-name">{dlInspect.title}</div>
                      <div className="ws-tool-file-sub">{dlInspect.uploader || 'Ready to download'}</div>
                    </div>
                  </div>
                )}
                {dlStatus && (
                  <div className={`ws-tool-result${dlStatus.error ? ' is-err' : ' is-ok'}`}>
                    <span>{dlStatus.error || dlStatus.outputPath || (typeof dlStatus.progress === 'number' ? `Progress: ${Math.round(dlStatus.progress)}%` : 'Ready')}</span>
                  </div>
                )}
              </div>
            ) : !selectedFile ? (
              <div className="ws-studio-empty">
                <button
                  type="button"
                  className="ws-tool-dropzone ws-studio-dropzone"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <div className="ws-studio-drop-icon">
                    {tool === 'image' ? (
                      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="3" y="3" width="18" height="18" rx="3" />
                        <circle cx="8.5" cy="8.5" r="1.5" />
                        <polyline points="21 15 16 10 5 21" />
                      </svg>
                    ) : (
                      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                        <polygon points="23 7 16 12 23 17 23 7" />
                        <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
                      </svg>
                    )}
                  </div>
                  <span className="ws-tool-dropzone-title">
                    Drop {tool === 'image' ? 'an image' : 'a video or audio file'} here, or click to browse
                  </span>
                  <span className="ws-tool-dropzone-hint">
                    {tool === 'image'
                      ? 'Formats: PNG · JPG · WEBP · AVIF · Background Removal · Crop'
                      : 'Video: MP4 · WEBM · MKV · GIF  |  Audio: MP3 · WAV · M4A · FLAC'}
                  </span>
                </button>

                <div className="ws-studio-formats-preview">
                  <span className="ws-studio-section-label">Supported Output Formats</span>
                  <div className="ws-studio-pill-grid">
                    {defaultFormats.map((fmt) => (
                      <span key={fmt} className="ws-studio-format-badge">{fmt.toUpperCase()}</span>
                    ))}
                  </div>
                </div>
              </div>
            ) : tool === 'image' ? (
              /* IMAGE STUDIO: Left-Right Layout + CropZoomStage + Live Ambient Canvas */
              <div className="ws-studio-split">
                <div className="ws-studio-stage ws-studio-stage--image">
                  {cropOpen && selectedFile.previewUrl ? (
                    <CropZoomStage
                      kind="image"
                      src={selectedFile.previewUrl}
                      crop={cropRect}
                      onCropChange={setCropRect}
                      onDone={() => setCropOpen(false)}
                    />
                  ) : selectedFile.previewUrl ? (
                    <img
                      src={selectedFile.previewUrl}
                      alt={selectedFile.name}
                      className="ws-studio-stage__img"
                      onLoad={(e) => drawAmbientMediaFrame(e.currentTarget, ambientCanvasRef.current)}
                    />
                  ) : null}
                  <div className="ws-studio-stage__bar">
                    <span className="ws-studio-stage__name" title={selectedFile.name}>{selectedFile.name}</span>
                  </div>
                </div>

                <div className="ws-studio-controls-deck">
                  <div className="ws-studio-block">
                    <span className="ws-studio-section-label">Quick AI Action</span>
                    <button
                      type="button"
                      className="ws-tool-primary-btn ws-studio-full-btn"
                      disabled={processing}
                      onClick={() => handleRunConvert({ removeBg: true, saveMode: 'copy' })}
                    >
                      {processing && progress !== null ? `Processing ${progress}%…` : processing ? 'Removing Background…' : 'Remove Background (PNG)'}
                    </button>
                  </div>

                  <div className="ws-studio-block">
                    <span className="ws-studio-section-label">Format</span>
                    <div className="ws-studio-pill-grid">
                      {imageFormats.map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          disabled={processing}
                          className={`ws-studio-format-pill${targetFormat === fmt ? ' is-active' : ''}`}
                          onClick={() => setTargetFormat(fmt)}
                        >
                          {fmt.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="ws-studio-block">
                    <span className="ws-studio-section-label">Quality · {qualityHint}</span>
                    <div className="ws-studio-seg-row">
                      {['low', 'med', 'high'].map((q) => (
                        <button
                          key={q}
                          type="button"
                          disabled={processing}
                          className={`ws-studio-format-pill${qualityTier === q ? ' is-active' : ''}`}
                          onClick={() => setQualityTier(q)}
                        >
                          {q === 'low' ? 'Low' : q === 'med' ? 'Med' : 'High'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="ws-studio-save-row">
                    <button
                      type="button"
                      className="ws-studio-ghost-btn"
                      disabled={processing}
                      onClick={() => handleRunConvert({ removeBg: false, saveMode: 'overwrite' })}
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      className="ws-tool-primary-btn"
                      style={{ flex: 1 }}
                      disabled={processing}
                      onClick={() => handleRunConvert({ removeBg: false, saveMode: 'copy' })}
                    >
                      {processing ? (progress !== null ? `${progress}%…` : 'Converting…') : `Save Copy (${targetFormat.toUpperCase()})`}
                    </button>
                  </div>

                  {selectedFile.file && (
                    <button
                      type="button"
                      className="ws-studio-ghost-btn ws-studio-full-btn"
                      onClick={() => onSendImageToChat?.(selectedFile.file)}
                    >
                      Ask Jarvis about this image
                    </button>
                  )}

                  {processing && progress !== null && (
                    <div className="ws-studio-progress">
                      <div className="ws-studio-progress__fill" style={{ width: `${progress}%` }} />
                    </div>
                  )}

                  {result && (
                    <div className={`ws-tool-result${result.ok ? ' is-ok' : ' is-err'}`}>
                      {result.ok ? <span>Saved: <code>{result.outputPath}</code></span> : <span>{result.error}</span>}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              /* MEDIA LAB: Zero-Remount YouTube-Style Widescreen Split + True OS Fullscreen */
              <div className="ws-media-split">
                <div
                  ref={stageBoxRef}
                  className={`ws-media-video-frame${isTheaterFs ? ' is-fullscreen' : ''}${videoPlaying ? ' is-playing' : ''}${(!videoPlaying || playerHudVisible) ? ' is-hud-visible' : ' is-hud-idle'}`}
                  onMouseMove={bumpPlayerHud}
                  onMouseEnter={bumpPlayerHud}
                  onMouseLeave={() => {
                    if (videoPlaying) setPlayerHudVisible(false);
                  }}
                >
                  {cropOpen && selectedFile.mediaKind === 'video' && selectedFile.previewUrl ? (
                    <CropZoomStage
                      kind="video"
                      src={selectedFile.previewUrl}
                      crop={cropRect}
                      onCropChange={setCropRect}
                      onDone={() => setCropOpen(false)}
                    />
                  ) : selectedFile.mediaKind === 'video' && selectedFile.previewUrl ? (
                    <>
                      {/* YouTube-Style Top Title Gradient (No 1280x720 pill) */}
                      <div className="ws-media-top-bar">
                        <span className="ws-media-top-title" title={selectedFile.name}>
                          {selectedFile.name}
                        </span>
                      </div>

                      <video
                        ref={videoPreviewRef}
                        src={selectedFile.previewUrl}
                        crossOrigin="anonymous"
                        playsInline
                        muted={videoMuted}
                        className="ws-studio-stage__video"
                        onClick={() => {
                          const v = videoPreviewRef.current;
                          if (!v) return;
                          if (v.paused) v.play().catch(() => {});
                          else v.pause();
                        }}
                        onDoubleClick={() => {
                          const next = !isTheaterFs;
                          setIsTheaterFs(next);
                          window.island?.windowControl?.(next ? 'enter-fullscreen' : 'exit-fullscreen');
                        }}
                        onPlay={() => setVideoPlaying(true)}
                        onPause={() => setVideoPlaying(false)}
                        onLoadedMetadata={(e) => {
                          const v = e.currentTarget;
                          setVideoDuration(v.duration || 0);
                          v.volume = videoVolume;
                          if (v.videoWidth && v.videoHeight) setVideoDims({ w: v.videoWidth, h: v.videoHeight });
                        }}
                        onLoadedData={(e) => drawAmbientMediaFrame(e.currentTarget, ambientCanvasRef.current, 1)}
                        onTimeUpdate={(e) => {
                          setVideoTime(e.currentTarget.currentTime || 0);
                        }}
                      />

                      {/* Thick, Tactile YouTube/iOS Bottom Overlay Transport */}
                      <div className="ws-media-overlay-bar">
                        <div
                          ref={scrubTrackRef}
                          className="ws-pro-scrub ws-pro-scrub--overlay"
                          onPointerDown={(e) => {
                            handleScrubPointer(e.clientX);
                            const onMove = (ev) => handleScrubPointer(ev.clientX);
                            const onUp = () => {
                              window.removeEventListener('pointermove', onMove);
                              window.removeEventListener('pointerup', onUp);
                            };
                            window.addEventListener('pointermove', onMove);
                            window.addEventListener('pointerup', onUp);
                          }}
                        >
                          <div
                            className="ws-pro-scrub__fill"
                            style={{ width: `${videoDuration > 0 ? (videoTime / videoDuration) * 100 : 0}%` }}
                          >
                            <span className="ws-pro-scrub__thumb" />
                          </div>
                        </div>

                        <div className="ws-media-overlay-row">
                          <div className="ws-media-overlay-left">
                            <button
                              type="button"
                              className="ws-yt-icon-btn"
                              onClick={() => {
                                const v = videoPreviewRef.current;
                                if (!v) return;
                                if (v.paused) v.play().catch(() => {});
                                else v.pause();
                              }}
                              aria-label={videoPlaying ? 'Pause' : 'Play'}
                            >
                              {videoPlaying ? (
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></svg>
                              ) : (
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4" /></svg>
                              )}
                            </button>
                            <span className="ws-pro-transport__time">
                              {formatMediaTime(videoTime)} / {formatMediaTime(videoDuration)}
                            </span>
                          </div>

                          <div className="ws-media-overlay-right">
                            <div className="ws-yt-vol-wrap">
                              <button
                                type="button"
                                className="ws-yt-icon-btn"
                                onClick={() => setVideoMuted((m) => !m)}
                                aria-label={videoMuted ? 'Unmute' : 'Mute'}
                              >
                                {videoMuted || videoVolume === 0 ? (
                                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" /><line x1="23" y1="9" x2="17" y2="15" /><line x1="17" y1="9" x2="23" y2="15" /></svg>
                                ) : (
                                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" /><path d="M15.54 8.46a5 5 0 0 1 0 7.07" /></svg>
                                )}
                              </button>
                              <div
                                className="ws-yt-vol-slider"
                                onPointerDown={(e) => {
                                  const track = e.currentTarget;
                                  const applyVol = (clientX) => {
                                    const rect = track.getBoundingClientRect();
                                    const next = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
                                    setVideoVolume(next);
                                    setVideoMuted(next === 0);
                                    if (videoPreviewRef.current) videoPreviewRef.current.volume = next;
                                  };
                                  applyVol(e.clientX);
                                  const onMove = (ev) => applyVol(ev.clientX);
                                  const onUp = () => {
                                    window.removeEventListener('pointermove', onMove);
                                    window.removeEventListener('pointerup', onUp);
                                  };
                                  window.addEventListener('pointermove', onMove);
                                  window.addEventListener('pointerup', onUp);
                                }}
                              >
                                <div className="ws-yt-vol-slider__fill" style={{ width: `${(videoMuted ? 0 : videoVolume) * 100}%` }}>
                                  <span className="ws-yt-vol-slider__thumb" />
                                </div>
                              </div>
                            </div>

                            <button
                              type="button"
                              className="ws-yt-icon-btn"
                              title={isTheaterFs ? 'Exit Fullscreen (Esc)' : 'Fullscreen'}
                              aria-label={isTheaterFs ? 'Exit Fullscreen' : 'Fullscreen'}
                              onClick={() => {
                                const next = !isTheaterFs;
                                setIsTheaterFs(next);
                                window.island?.windowControl?.(next ? 'enter-fullscreen' : 'exit-fullscreen');
                              }}
                            >
                              {isTheaterFs ? (
                                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <polyline points="4 14 10 14 10 20" /><polyline points="20 10 14 10 14 4" />
                                  <line x1="14" y1="10" x2="21" y2="3" /><line x1="3" y1="21" x2="10" y2="14" />
                                </svg>
                              ) : (
                                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <polyline points="15 3 21 3 21 9" /><polyline points="9 21 3 21 3 15" />
                                  <line x1="21" y1="3" x2="14" y2="10" /><line x1="3" y1="21" x2="10" y2="14" />
                                </svg>
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="ws-studio-audio-stage">
                      <div className="ws-studio-audio-badge">Audio File</div>
                      <div className="ws-studio-audio-title">{selectedFile.name}</div>
                      {selectedFile.previewUrl && (
                        <audio src={selectedFile.previewUrl} muted={videoMuted} controls className="ws-studio-audio-el" />
                      )}
                    </div>
                  )}
                </div>

                {/* Right Structured Export Glass Card with Gliding Active Pills */}
                <div className="ws-media-export-card">
                  <div className="ws-media-tray-group">
                    <span className="ws-media-tray-label">Video Format</span>
                    <div className="ws-media-seg-tray">
                      {videoFormats.map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          disabled={processing}
                          className={`ws-media-seg-btn${targetFormat === fmt ? ' is-active' : ''}`}
                          onClick={() => setTargetFormat(fmt)}
                        >
                          {targetFormat === fmt && (
                            <motion.div
                              layoutId="ws-export-fmt-glider"
                              className="ws-media-seg-glider"
                              transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                            />
                          )}
                          <span className="ws-media-seg-label">{fmt.toUpperCase()}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="ws-media-tray-group">
                    <span className="ws-media-tray-label">Extract Audio</span>
                    <div className="ws-media-seg-tray">
                      {audioFormats.map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          disabled={processing}
                          className={`ws-media-seg-btn${targetFormat === fmt ? ' is-active' : ''}`}
                          onClick={() => setTargetFormat(fmt)}
                        >
                          {targetFormat === fmt && (
                            <motion.div
                              layoutId="ws-export-fmt-glider"
                              className="ws-media-seg-glider"
                              transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                            />
                          )}
                          <span className="ws-media-seg-label">{fmt.toUpperCase()}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="ws-media-tray-group">
                    <span className="ws-media-tray-label">Quality</span>
                    <div className="ws-media-seg-tray">
                    {['low', 'med', 'high'].map((q) => (
                      <button
                        key={q}
                        type="button"
                        disabled={processing}
                        className={`ws-media-seg-btn${qualityTier === q ? ' is-active' : ''}`}
                        onClick={() => setQualityTier(q)}
                      >
                        {qualityTier === q && (
                          <motion.div
                            layoutId="ws-export-qual-glider"
                            className="ws-media-seg-glider"
                            transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                          />
                        )}
                        <span className="ws-media-seg-label">{q === 'low' ? 'Low' : q === 'med' ? 'Med' : 'High'}</span>
                      </button>
                    ))}
                    </div>
                  </div>

                  <div className="ws-media-meta-line">
                    <span title={selectedFile.name}>{selectedFile.name}</span>
                    <small>
                      {videoDims ? `${videoDims.w}×${videoDims.h} · ` : ''}
                      Target: {targetFormat.toUpperCase()} · {qualityHint}
                    </small>
                  </div>

                  <div className="ws-media-export-actions">
                    <button
                      type="button"
                      className="ws-tool-primary-btn ws-studio-full-btn"
                      disabled={processing}
                      onClick={() => handleRunConvert({ removeBg: false, saveMode: 'copy' })}
                    >
                      {processing
                        ? progress !== null
                          ? `Exporting ${progress}%…`
                          : 'Exporting…'
                        : `Export Media (${targetFormat.toUpperCase()})`}
                    </button>
                    <button
                      type="button"
                      className="ws-studio-ghost-btn ws-studio-full-btn"
                      disabled={processing}
                      onClick={() => handleRunConvert({ removeBg: false, saveMode: 'overwrite' })}
                    >
                      Overwrite Original
                    </button>
                  </div>

                  {processing && progress !== null && (
                    <div className="ws-studio-progress">
                      <div className="ws-studio-progress__fill" style={{ width: `${progress}%` }} />
                    </div>
                  )}

                  {result && (
                    <div className={`ws-tool-result${result.ok ? ' is-ok' : ' is-err'}`}>
                      {result.ok ? <span>Saved: <code>{result.outputPath}</code></span> : <span>{result.error}</span>}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}
