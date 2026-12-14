import { useState, useEffect, useRef } from 'react';
import { getTasks, addTask, toggleTask, toggleFocusTask, deleteTask, addTaskFocusSeconds, formatFocusTime, getTodayKey } from '../../lib/tasks';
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

  // --- Image & Media converter state ---
  const fileInputRef = useRef(null);
  const [selectedFile, setSelectedFile] = useState(null); // { name, path, previewUrl }
  const [inspectInfo, setInspectInfo] = useState(null); // { kind, targets }
  const [targetFormat, setTargetFormat] = useState('png');
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null); // { ok, outputPath, previewDataUrl, error }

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
    setSelectedFile(null);
    setInspectInfo(null);
    setResult(null);
    setProgress(null);
    setProcessing(false);
  }, [tool]);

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
    const previewUrl = file.type?.startsWith('image/') ? URL.createObjectURL(file) : null;
    setSelectedFile({ name: file.name, path: filePath, previewUrl, file });
    setResult(null);
    setProgress(null);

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

  const handleRunConvert = async ({ removeBg = false } = {}) => {
    if (!selectedFile?.path || !window.island?.converter?.run) {
      setResult({ ok: false, error: 'File path unavailable — please drop or browse a local file.' });
      return;
    }
    setProcessing(true);
    setResult(null);
    setProgress(0);
    try {
      const res = await window.island.converter.run({
        inputPath: selectedFile.path,
        targetFormat: removeBg ? 'png' : targetFormat,
        removeBg,
        quality: 90,
        saveMode: 'copy',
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
      ? 'Image & BG Tools'
      : tool === 'media'
        ? 'Video & Audio Converter'
        : tool === 'settings'
          ? 'AI Settings'
          : 'Tasks';

  const subtitle =
    tool === 'image'
      ? 'Remove backgrounds locally or convert images — and send them straight to chat.'
      : tool === 'media'
        ? 'Convert video and audio files locally using Island’s built-in FFmpeg pipeline.'
        : tool === 'settings'
          ? 'Configure your assistant name, provider, model, and speech language.'
          : 'Synced live with your Island notch checklist.';

  return (
    <div className={`ws-tool-panel${tool === 'tasks' ? ' ws-tool-panel--tasks' : ''}`}>
      <div className="ws-tool-header">
        <div>
          <h2 className="ws-tool-title">{title}</h2>
          <p className="ws-tool-subtitle">{subtitle}</p>
        </div>
      </div>

      {tool === 'settings' ? (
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
      ) : (
        <div
          className="ws-tool-converter"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer?.files?.[0];
            if (f) handlePickFile(f);
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept={tool === 'image' ? 'image/*' : 'video/*,audio/*'}
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handlePickFile(f);
              e.target.value = '';
            }}
          />

          {!selectedFile ? (
            <button
              type="button"
              className="ws-tool-dropzone"
              onClick={() => fileInputRef.current?.click()}
            >
              <span className="ws-tool-dropzone-title">
                Drop {tool === 'image' ? 'an image' : 'a video or audio file'} here, or click to browse
              </span>
              <span className="ws-tool-dropzone-hint">
                {tool === 'image' ? 'Supports PNG, JPG, WebP, AVIF' : 'Supports MP4, MOV, WebM, MKV, MP3, WAV, M4A'}
              </span>
            </button>
          ) : (
            <div className="ws-tool-file-card">
              <div className="ws-tool-file-top">
                {selectedFile.previewUrl && (
                  <img src={selectedFile.previewUrl} alt="" className="ws-tool-thumb" />
                )}
                <div className="ws-tool-file-meta">
                  <div className="ws-tool-file-name">{selectedFile.name}</div>
                  <div className="ws-tool-file-sub">
                    {inspectInfo?.kind ? `Detected: ${inspectInfo.kind}` : 'Ready to process'}
                  </div>
                </div>
                <button
                  type="button"
                  className="ws-tool-secondary-btn"
                  onClick={() => fileInputRef.current?.click()}
                >
                  Change
                </button>
              </div>

              <div className="ws-tool-controls">
                {tool === 'image' && (
                  <button
                    type="button"
                    className="ws-tool-primary-btn"
                    disabled={processing}
                    onClick={() => handleRunConvert({ removeBg: true })}
                  >
                    {processing ? 'Removing BG…' : 'Remove Background'}
                  </button>
                )}

                <div className="ws-tool-format-row">
                  <AppleDropdown
                    value={targetFormat}
                    width={120}
                    options={(inspectInfo?.targets?.length
                      ? inspectInfo.targets
                      : tool === 'image'
                        ? ['png', 'jpg', 'webp', 'avif']
                        : ['mp4', 'mp3', 'wav', 'webm', 'gif']
                    ).map((fmt) => ({ id: fmt, label: fmt.toUpperCase() }))}
                    onChange={(val) => {
                      if (!processing) setTargetFormat(val);
                    }}
                  />
                  <button
                    type="button"
                    className="ws-tool-secondary-btn"
                    disabled={processing}
                    onClick={() => handleRunConvert({ removeBg: false })}
                  >
                    {processing
                      ? progress !== null
                        ? `Converting ${progress}%…`
                        : 'Converting…'
                      : `Convert to ${targetFormat.toUpperCase()}`}
                  </button>
                </div>

                {tool === 'image' && selectedFile.file && (
                  <button
                    type="button"
                    className="ws-tool-secondary-btn"
                    onClick={() => onSendImageToChat?.(selectedFile.file)}
                  >
                    Ask Jarvis about this image
                  </button>
                )}
              </div>

              {result && (
                <div className={`ws-tool-result${result.ok ? ' is-ok' : ' is-err'}`}>
                  {result.ok ? (
                    <>
                      <span>Saved to: <code>{result.outputPath}</code></span>
                    </>
                  ) : (
                    <span>{result.error}</span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
