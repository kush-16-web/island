import React, { useEffect, useState } from 'react';

const SCALE_STOPS = [0, 1, 5, 10, 20, 50, 100];

function mbpsToRatio(mbps) {
  if (mbps == null || !Number.isFinite(mbps) || mbps <= 0) return 0;
  if (mbps >= 100) return 1;
  for (let i = 0; i < SCALE_STOPS.length - 1; i++) {
    const a = SCALE_STOPS[i];
    const b = SCALE_STOPS[i + 1];
    if (mbps <= b) {
      const segT = (mbps - a) / (b - a);
      return (i + segT) / (SCALE_STOPS.length - 1);
    }
  }
  return 1;
}

export default function SpeedTestPage() {
  const [testing, setTesting] = useState(false);
  const [phase, setPhase] = useState('idle'); // idle | ping | download | upload | done
  const [error, setError] = useState('');
  const [stats, setStats] = useState(() => {
    try {
      const saved = localStorage.getItem('island:last-speed-test');
      return saved ? JSON.parse(saved) : { pingMs: null, downloadMbps: null, uploadMbps: null, testedAt: null };
    } catch {
      return { pingMs: null, downloadMbps: null, uploadMbps: null, testedAt: null };
    }
  });

  useEffect(() => {
    const unsub = window.island?.network?.onSpeedProgress?.((p) => {
      if (!p) return;
      if (p.phase) setPhase(p.phase);
      setStats((prev) => ({
        ...prev,
        ...(p.pingMs != null ? { pingMs: p.pingMs } : {}),
        ...(p.downloadMbps != null ? { downloadMbps: p.downloadMbps } : {}),
        ...(p.uploadMbps != null ? { uploadMbps: p.uploadMbps } : {}),
      }));
    });
    return () => {
      if (typeof unsub === 'function') unsub();
    };
  }, []);

  const handleRun = async () => {
    if (testing || !window.island?.network?.runSpeedTest) return;
    setTesting(true);
    setError('');
    setPhase('ping');
    setStats({ pingMs: null, downloadMbps: null, uploadMbps: null, testedAt: null });
    try {
      const res = await window.island.network.runSpeedTest();
      if (res?.ok) {
        const next = {
          pingMs: res.pingMs,
          downloadMbps: res.downloadMbps,
          uploadMbps: res.uploadMbps,
          testedAt: res.testedAt || Date.now(),
        };
        setStats(next);
        setPhase('done');
        try { localStorage.setItem('island:last-speed-test', JSON.stringify(next)); } catch {}
      } else {
        setError(res?.error || 'Speed test failed');
        setPhase('idle');
      }
    } catch (err) {
      setError(err?.message || 'Speed test failed');
      setPhase('idle');
    } finally {
      setTesting(false);
    }
  };

  const activeMbps = testing
    ? (phase === 'upload' ? stats.uploadMbps : stats.downloadMbps)
    : stats.downloadMbps;

  const r = 45;
  const circ = 2 * Math.PI * r;
  const arcLen = circ * 0.75; // 270 deg open-bottom arc
  const fillRatio = mbpsToRatio(activeMbps);
  const dashOffset = arcLen * (1 - fillRatio);

  const arcSubLabel = testing
    ? (phase === 'ping' ? 'Ping…' : phase === 'download' ? 'Testing ↓' : phase === 'upload' ? 'Testing ↑' : 'Testing…')
    : 'Mbps';

  return (
    <div className="np-speed-arc-page">
      <div className="np-speed-tri">
        {/* Left Column: Download + Bottom-Left Ping */}
        <div className="np-speed-col np-speed-col--left">
          <div className={`np-speed-stat${testing && phase === 'download' ? ' is-active' : ''}`}>
            <span className="np-speed-stat-lbl">↓ Download</span>
            <span className="np-speed-stat-val">
              {stats.downloadMbps != null ? stats.downloadMbps : '—'}
              <small> Mbps</small>
            </span>
          </div>
          <div className="np-speed-ping-corner">
            {error ? (
              <span className="np-speed-status-txt is-err">{error}</span>
            ) : (
              <>
                <span className="np-speed-ping-val">{stats.pingMs != null ? `${stats.pingMs} ms` : '— ms'}</span>
                {stats.testedAt && (
                  <span className="np-speed-time">
                    · {new Date(stats.testedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                )}
              </>
            )}
          </div>
        </div>

        {/* Center Column: Padded Google-Style Open-Bottom Arc Gauge */}
        <div className="np-speed-gauge">
          <svg width="132" height="114" viewBox="0 0 132 114" className="np-speed-svg">
            <g transform="translate(66 61) rotate(135)">
              <circle
                cx="0"
                cy="0"
                r={r}
                className="np-speed-arc-bg"
                strokeDasharray={`${arcLen} ${circ}`}
              />
              <circle
                cx="0"
                cy="0"
                r={r}
                className="np-speed-arc-fg"
                strokeDasharray={`${arcLen} ${circ}`}
                strokeDashoffset={dashOffset}
              />
            </g>
          </svg>
          <div className="np-speed-gauge-center">
            <span className="np-speed-gauge-num">{activeMbps != null ? activeMbps : '—'}</span>
            <span className="np-speed-gauge-sub">{arcSubLabel}</span>
          </div>
          <span className="np-speed-tick is-0">0</span>
          <span className="np-speed-tick is-10">10</span>
          <span className="np-speed-tick is-100">100+</span>
        </div>

        {/* Right Column: Upload + Bottom-Right Action */}
        <div className="np-speed-col np-speed-col--right">
          <div className={`np-speed-stat${testing && phase === 'upload' ? ' is-active' : ''}`}>
            <span className="np-speed-stat-lbl">↑ Upload</span>
            <span className="np-speed-stat-val">
              {stats.uploadMbps != null ? stats.uploadMbps : '—'}
              <small> Mbps</small>
            </span>
          </div>
          <div className="np-speed-action-corner">
            <button
              type="button"
              className="np-speed-btn"
              onClick={handleRun}
              disabled={testing}
            >
              {testing ? 'Testing…' : stats.downloadMbps != null ? 'Retest' : 'Run Test'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
