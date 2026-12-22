import React from 'react';
import { IOSWeatherIcon } from './weather/IOSWeatherIcon';

function formatClock(dateOrMs) {
  const d = dateOrMs instanceof Date ? dateOrMs : new Date(dateOrMs);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

function formatDate(dateOrMs) {
  const d = dateOrMs instanceof Date ? dateOrMs : new Date(dateOrMs);
  const weekday = d.toLocaleDateString(undefined, { weekday: 'short' });
  const day = d.getDate();
  const month = d.toLocaleDateString(undefined, { month: 'short' });
  return `${weekday} ${day} ${month}`;
}

export function IdleWidget({
  type = 'none',
  now = Date.now(),
  weather = null,
  battery = { level: 85, charging: false },
  cpuPercent = 14,
  taskStats = { ratio: '2/7', completed: 2, total: 7 },
  activeTimer = null,
  compact = false,
}) {
  const [showBatteryPct, setShowBatteryPct] = React.useState(() => {
    try { return localStorage.getItem('island:show-battery-percent') !== 'false'; } catch { return true; }
  });

  React.useEffect(() => {
    const onPref = () => {
      try { setShowBatteryPct(localStorage.getItem('island:show-battery-percent') !== 'false'); } catch {}
    };
    window.addEventListener('island:osd-prefs-changed', onPref);
    window.addEventListener('storage', onPref);
    return () => {
      window.removeEventListener('island:osd-prefs-changed', onPref);
      window.removeEventListener('storage', onPref);
    };
  }, []);

  if (!type || type === 'none') return null;

  switch (type) {
    case 'clock':
      return (
        <span className="idle-widget idle-widget--clock idle__time" title="System Time">
          {formatClock(now)}
        </span>
      );

    case 'date':
      return (
        <span className="idle-widget idle-widget--date idle__date" title="Today">
          <svg
            className="idle-widget__icon"
            viewBox="0 0 16 16"
            width={12}
            height={12}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="2" y="3.5" width="12" height="10.5" rx="2.5" />
            <path d="M2 7h12" />
            <path d="M5 2v2.5M11 2v2.5" />
          </svg>
          <span>{compact ? new Date(now).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : formatDate(now)}</span>
        </span>
      );

    case 'weather': {
      const temp = weather && (weather.temperature != null || weather.temp != null)
        ? Math.round(weather.temperature ?? weather.temp)
        : null;
      const code = weather?.weatherCode ?? 0;
      const isDay = weather?.isDay ?? true;
      return (
        <span className="idle-widget idle-widget--weather idle__weather" title="Local Weather">
          <IOSWeatherIcon code={code} isDay={isDay} size={15} monochrome />
          <span className="idle-widget__temp">{temp != null ? `${temp}°` : '--°'}</span>
        </span>
      );
    }

    case 'battery': {
      const level = Math.max(0, Math.min(100, Math.round(battery?.level ?? 85)));
      const isCharging = Boolean(battery?.charging);
      const isLow = level <= 20 && !isCharging;
      const fillCol = isCharging ? '#30D158' : isLow ? '#FF453A' : '#ffffff';
      const trackCol = isCharging ? 'rgba(48, 209, 88, 0.28)' : isLow ? 'rgba(255, 69, 58, 0.3)' : 'rgba(255, 255, 255, 0.22)';
      const w = showBatteryPct ? 26 : 20;
      const h = showBatteryPct ? 12 : 10;
      const rx = showBatteryPct ? 3.5 : 3;
      const fillW = (w * level) / 100;
      const innerTextDark = level >= 45 || isCharging;
      return (
        <span
          className="idle-widget idle-widget--battery"
          style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}
          title={`Battery: ${level}%${isCharging ? ' (Charging)' : ''}`}
        >
          <svg width={w + 3} height={h} viewBox={`0 0 ${w + 3} ${h}`} style={{ display: 'block' }}>
            <defs>
              <clipPath id="idle-bat-clip">
                <rect x="0" y="0" width={w} height={h} rx={rx} />
              </clipPath>
            </defs>
            <rect x="0" y="0" width={w} height={h} rx={rx} fill={trackCol} />
            <g clipPath="url(#idle-bat-clip)">
              <rect x="0" y="0" width={fillW} height={h} fill={fillCol} />
            </g>
            <rect x={w + 0.8} y={showBatteryPct ? 3.8 : 3} width="1.5" height={showBatteryPct ? 4.4 : 4} rx="0.7" fill={trackCol} />
            {!showBatteryPct && isCharging && (
              <polygon
                points="11.2 1.2 6.8 5.6 9.8 5.6 8.8 8.8 13.2 4.4 10.2 4.4"
                fill="#ffffff"
                stroke="#0b0b0e"
                strokeWidth="1.4"
                strokeLinejoin="round"
                style={{ paintOrder: 'stroke' }}
              />
            )}
          </svg>
          {showBatteryPct && (
            <span
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                width: w,
                height: h,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 1,
                fontSize: 8.5,
                fontWeight: 800,
                letterSpacing: '-0.02em',
                fontVariantNumeric: 'tabular-nums',
                color: innerTextDark ? '#0b0b0e' : '#ffffff',
                pointerEvents: 'none',
              }}
            >
              {isCharging && (
                <svg width="5.5" height="7.5" viewBox="0 0 10 14" fill="currentColor" aria-hidden="true">
                  <path d="M5.5 0L0 7.5H4L3 14L10 5.5H5.5L6.5 0H5.5Z" />
                </svg>
              )}
              <span>{level}</span>
            </span>
          )}
        </span>
      );
    }

    case 'timer': {
      const timerText = activeTimer
        ? (activeTimer.display || `${Math.floor(activeTimer.remaining / 60)}:${String(activeTimer.remaining % 60).padStart(2, '0')}`)
        : '--:--';
      return (
        <span className="idle-widget idle-widget--timer" title="Active Timer">
          <svg
            className="idle-widget__icon"
            viewBox="0 0 16 16"
            width={12}
            height={12}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="8" cy="8.5" r="5.5" />
            <path d="M8 5.5v3l2 1" />
            <path d="M7 1.5h2" />
          </svg>
          <span>{timerText}</span>
        </span>
      );
    }

    case 'cpu': {
      const cpu = Math.max(1, Math.min(100, Math.round(cpuPercent ?? 14)));
      return (
        <span className="idle-widget idle-widget--cpu" title={`CPU Usage: ${cpu}%`}>
          <svg
            className="idle-widget__icon"
            viewBox="0 0 16 16"
            width={12}
            height={12}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" />
            <path d="M6 1.5v2M10 1.5v2M6 12.5v2M10 12.5v2M1.5 6h2M1.5 10h2M12.5 6h2M12.5 10h2" />
          </svg>
          <span>{cpu}%</span>
        </span>
      );
    }

    case 'tasks': {
      const ratio = taskStats?.ratio || '2/7';
      return (
        <span className="idle-widget idle-widget--tasks" title={`Tasks: ${taskStats?.completed ?? 2}/${taskStats?.total ?? 7} completed`}>
          <svg
            className="idle-widget__icon"
            viewBox="0 0 16 16"
            width={12}
            height={12}
            fill="none"
            stroke="#10b981"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3 8.5l3.5 3.5 6.5-7" />
          </svg>
          <span>{ratio}</span>
        </span>
      );
    }

    default:
      return null;
  }
}

export default IdleWidget;
