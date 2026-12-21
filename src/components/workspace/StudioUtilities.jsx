import { useCallback, useEffect, useState } from 'react';

const TRANSLATE_LANGS = [
  { code: 'auto', label: 'Auto Detect' },
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'Hindi' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'zh-CN', label: 'Chinese' },
  { code: 'ar', label: 'Arabic' },
  { code: 'id', label: 'Indonesian' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'ru', label: 'Russian' },
];

export function TranslatorPanel() {
  const [sourceLang, setSourceLang] = useState('auto');
  const [targetLang, setTargetLang] = useState('hi');
  const [inputText, setInputText] = useState('');
  const [outputText, setOutputText] = useState('');
  const [detected, setDetected] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  const runTranslate = useCallback(async (textVal, sl, tl) => {
    const clean = String(textVal || '').trim();
    if (!clean) {
      setOutputText('');
      setDetected('');
      setError('');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await window.island?.translator?.translate?.({ text: clean, sourceLang: sl, targetLang: tl });
      if (res?.ok) {
        setOutputText(res.translated || '');
        setDetected(res.detectedLang || '');
      } else {
        setError(res?.error || 'Translation unavailable');
      }
    } catch {
      setError('Translation failed');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      if (inputText.trim()) runTranslate(inputText, sourceLang, targetLang);
    }, 420);
    return () => clearTimeout(t);
  }, [inputText, sourceLang, targetLang, runTranslate]);

  const handleSwap = () => {
    if (sourceLang === 'auto' && !detected) return;
    const nextSource = targetLang;
    const nextTarget = sourceLang === 'auto' ? detected : sourceLang;
    setSourceLang(nextSource);
    setTargetLang(nextTarget);
    if (outputText) setInputText(outputText);
  };

  return (
    <div className="ws-bento-grid ws-bento-grid--2col">
      <div className="ws-glass-bento">
        <div className="ws-bento-top">
          <select
            className="ws-glass-select"
            value={sourceLang}
            onChange={(e) => setSourceLang(e.target.value)}
            aria-label="Source language"
          >
            {TRANSLATE_LANGS.map((l) => (
              <option key={l.code} value={l.code}>{l.label}</option>
            ))}
          </select>
          {sourceLang === 'auto' && detected && (
            <span className="ws-bento-badge">Detected: {detected.toUpperCase()}</span>
          )}
          <button
            type="button"
            className="ws-studio-ghost-btn"
            onClick={() => { setInputText(''); setOutputText(''); setError(''); }}
          >
            Clear
          </button>
        </div>
        <textarea
          className="ws-translator-area"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          placeholder="Type or paste text to translate…"
          rows={7}
        />
      </div>

      <div className="ws-glass-bento">
        <div className="ws-bento-top">
          <button
            type="button"
            className="ws-studio-ghost-btn"
            onClick={handleSwap}
            title="Swap languages"
          >
            ⇄ Swap
          </button>
          <select
            className="ws-glass-select"
            value={targetLang}
            onChange={(e) => setTargetLang(e.target.value)}
            aria-label="Target language"
          >
            {TRANSLATE_LANGS.filter((l) => l.code !== 'auto').map((l) => (
              <option key={l.code} value={l.code}>{l.label}</option>
            ))}
          </select>
          <div style={{ display: 'flex', gap: 6, marginLeft: 'auto' }}>
            <button
              type="button"
              className="ws-studio-ghost-btn"
              disabled={!outputText}
              onClick={() => {
                if (!outputText) return;
                navigator.clipboard?.writeText(outputText);
                setCopied(true);
                setTimeout(() => setCopied(false), 1400);
              }}
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
            <button
              type="button"
              className="ws-studio-ghost-btn"
              disabled={!outputText}
              onClick={() => {
                if (!outputText || !window.speechSynthesis) return;
                window.speechSynthesis.cancel();
                const u = new SpeechSynthesisUtterance(outputText);
                u.lang = targetLang;
                window.speechSynthesis.speak(u);
              }}
            >
              Speak
            </button>
          </div>
        </div>
        <div className="ws-translator-output">
          {busy ? 'Translating…' : error ? <span style={{ color: '#fca5a5' }}>{error}</span> : (outputText || <span className="ws-muted">Translation appears live here…</span>)}
        </div>
      </div>
    </div>
  );
}

const FALLBACK_RATES = {
  USD: 1,
  INR: 85.2,
  EUR: 0.92,
  GBP: 0.79,
  JPY: 154.5,
  AED: 3.67,
  IDR: 16150,
  CAD: 1.43,
  AUD: 1.58,
};

export function QuickToolsPanel() {
  const [amount, setAmount] = useState('100');
  const [fromCur, setFromCur] = useState('USD');
  const [toCur, setToCur] = useState('INR');
  const [rates, setRates] = useState(() => {
    try {
      const cached = JSON.parse(localStorage.getItem('island_fx_rates') || 'null');
      if (cached?.rates) return cached.rates;
    } catch {}
    return FALLBACK_RATES;
  });
  const [rateUpdated, setRateUpdated] = useState('');

  useEffect(() => {
    fetch('https://open.er-api.com/v6/latest/USD')
      .then((r) => r.json())
      .then((d) => {
        if (d?.rates) {
          setRates(d.rates);
          setRateUpdated('Live');
          try { localStorage.setItem('island_fx_rates', JSON.stringify({ rates: d.rates, at: Date.now() })); } catch {}
        }
      })
      .catch(() => setRateUpdated('Cached'));
  }, []);

  const num = Number(amount) || 0;
  const usdBase = rates[fromCur] ? num / rates[fromCur] : 0;
  const converted = rates[toCur] ? usdBase * rates[toCur] : 0;
  const unitRate = rates[fromCur] && rates[toCur] ? rates[toCur] / rates[fromCur] : 0;

  const [unitVal, setUnitVal] = useState('10');
  const [unitMode, setUnitMode] = useState('c_to_f');
  const uNum = Number(unitVal) || 0;
  const unitOut =
    unitMode === 'c_to_f'
      ? `${((uNum * 9) / 5 + 32).toFixed(1)} °F`
      : unitMode === 'km_to_mi'
        ? `${(uNum * 0.621371).toFixed(2)} mi`
        : `${(uNum * 2.20462).toFixed(2)} lb`;

  const currencies = ['USD', 'INR', 'EUR', 'GBP', 'JPY', 'AED', 'IDR', 'CAD', 'AUD'];

  return (
    <div className="ws-bento-grid ws-bento-grid--2col">
      <div className="ws-glass-bento">
        <div className="ws-bento-top">
          <span className="ws-bento-title">Currency Converter</span>
          <span className="ws-bento-badge">{rateUpdated || 'Live'}</span>
        </div>
        <div className="ws-fx-row">
          <input
            type="number"
            className="ws-tool-input"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            style={{ flex: 1 }}
          />
          <select className="ws-glass-select" value={fromCur} onChange={(e) => setFromCur(e.target.value)}>
            {currencies.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <button
            type="button"
            className="ws-studio-ghost-btn"
            onClick={() => { setFromCur(toCur); setToCur(fromCur); }}
            title="Swap"
          >
            ⇄
          </button>
          <select className="ws-glass-select" value={toCur} onChange={(e) => setToCur(e.target.value)}>
            {currencies.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div className="ws-fx-result">
          {converted.toLocaleString(undefined, { maximumFractionDigits: 2 })} <span>{toCur}</span>
        </div>
        <div className="ws-muted" style={{ fontSize: 12 }}>
          1 {fromCur} = {unitRate.toFixed(4)} {toCur}
        </div>
      </div>

      <div className="ws-glass-bento">
        <div className="ws-bento-top">
          <span className="ws-bento-title">Quick Unit Converter</span>
        </div>
        <div className="ws-fx-row">
          <input
            type="number"
            className="ws-tool-input"
            value={unitVal}
            onChange={(e) => setUnitVal(e.target.value)}
            style={{ flex: 1 }}
          />
          <select className="ws-glass-select" value={unitMode} onChange={(e) => setUnitMode(e.target.value)}>
            <option value="c_to_f">°C → °F</option>
            <option value="km_to_mi">km → mi</option>
            <option value="kg_to_lb">kg → lb</option>
          </select>
        </div>
        <div className="ws-fx-result">{unitOut}</div>
        <div className="ws-muted" style={{ fontSize: 12 }}>Instant offline conversion</div>
      </div>
    </div>
  );
}

const CLEANER_ITEMS = [
  {
    id: 'user_temp',
    title: 'User Temp Cache',
    desc: 'Clears temporary app files inside your %TEMP% folder (skips files currently in use).',
    cmd: 'del /q /f /s "%TEMP%\\*"',
  },
  {
    id: 'win_temp',
    title: 'Windows Temp Folder',
    desc: 'Removes stale system temporary files inside C:\\Windows\\Temp.',
    cmd: 'del /q /f /s "C:\\Windows\\Temp\\*"',
  },
  {
    id: 'dns_flush',
    title: 'DNS Resolver Cache',
    desc: 'Flushes stale DNS entries to fix slow or broken website lookups.',
    cmd: 'ipconfig /flushdns',
  },
  {
    id: 'store_reset',
    title: 'Microsoft Store Cache',
    desc: 'Resets stuck Windows Store downloads and package cache.',
    cmd: 'wsreset.exe',
  },
  {
    id: 'disk_cleanup',
    title: 'Windows Drive Cleanup',
    desc: 'Opens native Windows Disk Cleanup to reclaim Recycle Bin & update space.',
    cmd: 'cleanmgr.exe',
  },
];

export function SystemCleanerPanel() {
  const [runningId, setRunningId] = useState('');
  const [statusMap, setStatusMap] = useState({});
  const [copiedId, setCopiedId] = useState('');

  const handleRun = async (id) => {
    setRunningId(id);
    try {
      const res = await window.island?.cleaner?.run?.(id);
      setStatusMap((p) => ({
        ...p,
        [id]: res?.message || (res?.ok ? 'Done!' : 'Could not complete'),
      }));
    } catch {
      setStatusMap((p) => ({ ...p, [id]: 'Error running cleanup' }));
    } finally {
      setRunningId('');
    }
  };

  return (
    <div className="ws-cleaner-list">
      {CLEANER_ITEMS.map((item) => (
        <div key={item.id} className="ws-glass-bento ws-cleaner-row">
          <div className="ws-cleaner-meta">
            <div className="ws-bento-title">{item.title}</div>
            <div className="ws-muted" style={{ fontSize: 12 }}>{item.desc}</div>
            <code className="ws-cleaner-cmd">{item.cmd}</code>
            {statusMap[item.id] && <div className="ws-cleaner-status">{statusMap[item.id]}</div>}
          </div>
          <div className="ws-cleaner-actions">
            <button
              type="button"
              className="ws-studio-ghost-btn"
              onClick={() => {
                navigator.clipboard?.writeText(item.cmd);
                setCopiedId(item.id);
                setTimeout(() => setCopiedId(''), 1300);
              }}
            >
              {copiedId === item.id ? 'Copied' : 'Copy'}
            </button>
            <button
              type="button"
              className="ws-tool-primary-btn"
              disabled={runningId === item.id}
              onClick={() => handleRun(item.id)}
            >
              {runningId === item.id ? 'Running…' : 'Run'}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
