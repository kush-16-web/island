import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { IosMenu } from '../ui/IosMenu';
import CompanionEyes from '../CompanionEyes';
import IOSWeatherIcon from './IOSWeatherIcon';
import WeatherAtmosphere from './WeatherAtmosphere';
import WeatherCelestialEmblem from './WeatherCelestialEmblem';
import WeatherSplineCurve from './WeatherSplineCurve';
import { useWeather } from '../../hooks/useWeather';

/**
 * WeatherPanel: Redesigned Apple Weather Continuous Surface for Island.
 * 
 * Features:
 * - 100% continuous unified surface filling the notch with zero outer bleed.
 * - Dynamic atmospheric background (Night, Sunny, Rainy, Cloudy) isolated strictly to this view.
 * - Header: < Weather back button, Companion Eyes (● ●), and options (···).
 * - Hero: Real location pin + city, large temperature, condition, H/L range, and Apple SF Symbol emblem.
 * - Forecast: Seamless toggle between Hourly (with Catmull-Rom spline curve) and 7 days (with Apple range bars).
 * - Height-locked forecast container preventing any harsh layout shifts.
 * - Bottom metrics: Single horizontal row for Feels like, Humidity, Wind, Rain.
 * - Grounded entirely in real Open-Meteo & MSN telemetry.
 */
export default function WeatherPanel({
  weather: propWeather = null,
  onBack = () => {},
  companionMood = 'idle',
  companionAnimations = true,
  onOpenSettings,
}) {
  const { weather: hookWeather, refresh } = useWeather();
  const activeW = propWeather || hookWeather || {};

  const [activeTab, setActiveTab] = useState('hourly'); // 'hourly' | 'weekly'
  const [previewScene, setPreviewScene] = useState(null); // null | 'clear' | 'mostly-clear' | 'partly-cloudy' | 'mostly-cloudy' | 'overcast' | 'golden-hour' | 'sunset' | 'twilight'
  const [showMenu, setShowMenu] = useState(false);
  const [atmosphereState, setAtmosphereState] = useState({ active: true, type: 'daylight-webgl' });

  // Development atmosphere preview scenarios (never persisted to storage or telemetry)
  const PREVIEW_SCENARIOS = {
    clear: { elev: 54, cloud: 2, code: 0, isDay: true, label: 'Clear Noon' },
    'clear-ice-halo': { elev: 48, cloud: 12, code: 0, isDay: true, temp: -2, visibility: 10000, forceHalo: true, label: 'Clear Daylight (Ice Halo)' },
    'partly-cloudy': { elev: 32, cloud: 45, code: 2, isDay: true, label: 'Partly Cloudy' },
    overcast: { elev: 18, cloud: 95, code: 3, isDay: true, label: 'Overcast Deck' },
    'golden-hour': { elev: 6.5, cloud: 25, code: 1, isDay: true, label: 'Golden Hour' },
    sunset: { elev: 1.0, cloud: 35, code: 1, isDay: true, label: 'Sunset Glow' },
    twilight: { elev: -3.5, cloud: 15, code: 0, isDay: false, label: 'Civil Twilight (Blue Hour)' },
    'clear-night-full': {
      elev: -28, cloud: 0, code: 0, isDay: false,
      lunar: { fractionIlluminated: 0.99, waxing: true, phaseName: 'Full Moon', altitude: 48 },
      label: 'Clear Night (Full Moon)',
    },
    'clear-night-crescent': {
      elev: -32, cloud: 5, code: 0, isDay: false,
      lunar: { fractionIlluminated: 0.22, waxing: true, phaseName: 'Waxing Crescent', altitude: 38 },
      label: 'Clear Night (Crescent Moon)',
    },
    'clear-night-quarter': {
      elev: -30, cloud: 8, code: 0, isDay: false,
      lunar: { fractionIlluminated: 0.52, waxing: false, phaseName: 'Third Quarter', altitude: 42 },
      label: 'Clear Night (Quarter Moon)',
    },
    'cloudy-night': {
      elev: -25, cloud: 68, code: 2, isDay: false,
      lunar: { fractionIlluminated: 0.85, waxing: true, phaseName: 'Waxing Gibbous', altitude: 35 },
      label: 'Cloudy Night',
    },
    'light-rain': { elev: 22, cloud: 85, code: 61, isDay: true, precip: 40, label: 'Light Rain' },
    'heavy-rain': { elev: 18, cloud: 96, code: 65, isDay: true, precip: 90, label: 'Heavy Rain' },
    thunderstorm: { elev: 14, cloud: 98, code: 95, isDay: true, precip: 95, label: 'Thunderstorm' },
    snow: { elev: 15, cloud: 88, code: 71, isDay: true, precip: 75, label: 'Snow' },
    fog: { elev: 20, cloud: 75, code: 45, isDay: true, visibility: 800, label: 'Fog & Mist' },
  };

  // Telemetry resolution
  const city = activeW.city || activeW.location?.city || 'Local Weather';
  const tempVal = activeW.temp ?? activeW.temperature ?? 24;
  const highVal = activeW.high ?? tempVal;
  const lowVal = activeW.low ?? Math.max(0, tempVal - 8);
  const condText = activeW.condition || 'Clear sky';
  const codeVal = Number(activeW.weatherCode ?? 0);
  const isDayVal = activeW.isDay !== undefined ? Boolean(activeW.isDay) : true;
  const feelsLikeVal = activeW.feelsLike ?? tempVal;
  const humidityVal = activeW.humidity ?? 45;
  const windVal = activeW.windDisplay || (activeW.windSpeed ? `${activeW.windSpeed} km/h` : '5 km/h');
  const rainVal = activeW.rainChance ?? 0;

  // Active atmospheric values modulated by development preview when active
  const activeElev = previewScene
    ? PREVIEW_SCENARIOS[previewScene].elev
    : (activeW.astronomy?.solarElevation ?? (isDayVal ? 28 : -30));

  const activeCloud = previewScene
    ? PREVIEW_SCENARIOS[previewScene].cloud
    : activeW.cloudCover;

  const activeCode = previewScene
    ? PREVIEW_SCENARIOS[previewScene].code
    : codeVal;

  const activeIsDay = previewScene
    ? PREVIEW_SCENARIOS[previewScene].isDay
    : isDayVal;

  const activeLunar = previewScene && PREVIEW_SCENARIOS[previewScene].lunar
    ? PREVIEW_SCENARIOS[previewScene].lunar
    : activeW.astronomy?.lunar;

  const activePrecip = previewScene && PREVIEW_SCENARIOS[previewScene].precip !== undefined
    ? PREVIEW_SCENARIOS[previewScene].precip
    : rainVal;

  const activeVisibility = previewScene && PREVIEW_SCENARIOS[previewScene].visibility !== undefined
    ? PREVIEW_SCENARIOS[previewScene].visibility
    : (activeW.visibility ?? 10000);

  const PREVIEW_CONDITION_LABELS = {
    clear: 'Clear',
    'clear-ice-halo': '22° Ice Halo',
    'partly-cloudy': 'Partly Cloudy',
    overcast: 'Overcast',
    'golden-hour': 'Golden Hour',
    sunset: 'Sunset',
    twilight: 'Clear',
    'moon-waxing': 'Clear',
    'moon-quarter': 'Clear',
    'moon-full': 'Clear',
    'moon-cloudy': 'Partly Cloudy',
    'light-rain': 'Light Rain',
    'heavy-rain': 'Heavy Rain',
    thunderstorm: 'Thunderstorm',
    snow: 'Snow',
    fog: 'Foggy',
  };

  const displayCondition = previewScene ? (PREVIEW_CONDITION_LABELS[previewScene] || PREVIEW_SCENARIOS[previewScene]?.label || condText) : condText;

  const isRaining = (activeCode >= 51 && activeCode <= 67) || (activeCode >= 80 && activeCode <= 82) || activeCode >= 95;
  const isHeavyRain = activeCode === 65 || activeCode === 82 || activeCode >= 95;
  const isSnowing = (activeCode >= 71 && activeCode <= 77) || activeCode === 85 || activeCode === 86;

  const headerRef = useRef(null);
  const tabsPillRef = useRef(null);
  const metricsPillRef = useRef(null);
  const splashCanvasRef = useRef(null);
  const snowCanvasRef = useRef(null);
  const wasRainingRef = useRef(false);
  const postRainDripUntilRef = useRef(0);
  const [dripActive, setDripActive] = useState(false);

  const [snowCapVisible, setSnowCapVisible] = useState(false);
  const [snowCapMelting, setSnowCapMelting] = useState(false);
  const [snowAccumActive, setSnowAccumActive] = useState(false);
  const snowWipeDirRef = useRef(0);
  const prevTabRef = useRef(activeTab);

  useEffect(() => {
    if (prevTabRef.current !== activeTab) {
      const dir = activeTab === 'weekly' ? 1 : -1;
      prevTabRef.current = activeTab;
      if (snowAccumActive) {
        snowWipeDirRef.current = dir;
      }
    }
  }, [activeTab, snowAccumActive]);

  useEffect(() => {
    if (isRaining) {
      wasRainingRef.current = true;
      setDripActive(true);
      return undefined;
    }
    if (wasRainingRef.current) {
      wasRainingRef.current = false;
      postRainDripUntilRef.current = Date.now() + 25000;
      setDripActive(true);
      const timer = setTimeout(() => {
        if (Date.now() >= postRainDripUntilRef.current) {
          setDripActive(false);
        }
      }, 25200);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [isRaining]);

  useEffect(() => {
    if (isSnowing) {
      setSnowCapVisible(true);
      setSnowCapMelting(false);
      setSnowAccumActive(true);
      return undefined;
    }
    if (snowCapVisible) {
      setSnowCapMelting(true);
      const timer = setTimeout(() => {
        setSnowCapVisible(false);
        setSnowCapMelting(false);
      }, 3000);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [isSnowing, snowCapVisible]);

  // Dynamic 1D Heightmap Snow Cluster on top of Glass Pills
  useEffect(() => {
    const canvas = snowCanvasRef.current;
    const host = headerRef.current;
    if (!snowAccumActive || !canvas || !host) return undefined;

    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    const r = host.getBoundingClientRect();
    const w = Math.max(100, Math.round(r.width));
    const h = Math.max(56, Math.round(r.height + 24));
    canvas.width = w;
    canvas.height = h;

    const snowHeights = new Float32Array(w);
    const puffs = [];
    let activeSweep = null; // { x, endX, dir }
    const flakes = Array.from({ length: 22 }, () => ({
      x: Math.random() * w,
      y: Math.random() * 14,
      vy: 0.45 + Math.random() * 0.55,
      vx: (Math.random() - 0.5) * 0.35,
      r: 0.9 + Math.random() * 1.1,
    }));

    const getPillBoxes = () => {
      const hr = host.getBoundingClientRect();
      const boxes = [];
      for (const el of [tabsPillRef.current, metricsPillRef.current]) {
        if (!el) continue;
        const pr = el.getBoundingClientRect();
        boxes.push({
          left: Math.max(0, Math.round(pr.left - hr.left + 8)),
          right: Math.min(w - 1, Math.round(pr.right - hr.left - 8)),
        });
      }
      return boxes;
    };

    let rafId = 0;
    const tick = () => {
      ctx.clearRect(0, 0, w, h);
      const boxes = getPillBoxes();
      const pillTopY = 16;

      // Start smooth directional sweep across Hourly/7days pill when toggled
      if (snowWipeDirRef.current !== 0 && boxes[0]) {
        const dir = snowWipeDirRef.current;
        snowWipeDirRef.current = 0;
        const b0 = boxes[0];
        activeSweep = {
          x: dir > 0 ? b0.left : b0.right,
          endX: dir > 0 ? b0.right : b0.left,
          dir,
          step: Math.max(3, (b0.right - b0.left) / 14),
        };
      }

      if (activeSweep) {
        const prevX = activeSweep.x;
        activeSweep.x += activeSweep.dir * activeSweep.step;
        const lo = Math.max(0, Math.floor(Math.min(prevX, activeSweep.x)));
        const hi = Math.min(w - 1, Math.ceil(Math.max(prevX, activeSweep.x)));
        for (let x = lo; x <= hi; x++) {
          if (snowHeights[x] > 0.25 && Math.random() < 0.28) {
            puffs.push({
              x,
              y: pillTopY - snowHeights[x] * 0.6,
              vx: activeSweep.dir * (0.45 + Math.random() * 0.75) + (Math.random() - 0.5) * 0.3,
              vy: 0.12 + Math.random() * 0.42,
              r: 0.8 + Math.random() * 0.9,
              life: 0.75,
            });
          }
          snowHeights[x] *= 0.18;
        }
        if ((activeSweep.dir > 0 && activeSweep.x >= activeSweep.endX) || (activeSweep.dir < 0 && activeSweep.x <= activeSweep.endX)) {
          activeSweep = null;
        }
      }

      // Update falling snowflakes -> collide & accumulate into heightmap
      if (isSnowing) {
        for (const f of flakes) {
          f.y += f.vy;
          f.x += f.vx + Math.sin(f.y * 0.08) * 0.2;
          if (f.x < 0) f.x += w;
          if (f.x >= w) f.x -= w;

          const col = Math.floor(f.x);
          const onPill = boxes.some((b) => col >= b.left && col <= b.right);
          const targetY = onPill ? pillTopY - snowHeights[col] : h + 4;

          if (onPill && f.y >= targetY) {
            snowHeights[col] = Math.min(5.2, snowHeights[col] + 0.65);
            if (col > 0) snowHeights[col - 1] = Math.min(5.2, snowHeights[col - 1] + 0.35);
            if (col < w - 1) snowHeights[col + 1] = Math.min(5.2, snowHeights[col + 1] + 0.35);
            f.x = Math.random() * w;
            f.y = -4;
          } else if (f.y > h) {
            f.x = Math.random() * w;
            f.y = -4;
          }

          ctx.fillStyle = 'rgba(245, 250, 255, 0.72)';
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Smooth diffusion & gradual melt when snow stops
      let maxH = 0;
      for (let x = 1; x < w - 1; x++) {
        snowHeights[x] = snowHeights[x] * 0.7 + (snowHeights[x - 1] + snowHeights[x + 1]) * 0.15;
        if (!isSnowing) snowHeights[x] *= 0.982;
        if (snowHeights[x] > maxH) maxH = snowHeights[x];
      }

      // Draw accumulated snow ridges resting along top of each pill
      for (const b of boxes) {
        const span = Math.max(1, b.right - b.left);
        ctx.beginPath();
        ctx.moveTo(b.left, pillTopY + 1);
        for (let x = b.left; x <= b.right; x++) {
          const t = (x - b.left) / span;
          const cornerTaper = Math.min(1, Math.min(t, 1 - t) * 8);
          const sh = snowHeights[x] * cornerTaper;
          ctx.lineTo(x, pillTopY + 0.8 - sh);
        }
        ctx.lineTo(b.right, pillTopY + 1);
        ctx.closePath();

        const grad = ctx.createLinearGradient(0, pillTopY - 5, 0, pillTopY + 1);
        grad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
        grad.addColorStop(1, 'rgba(195, 226, 255, 0.72)');
        ctx.fillStyle = grad;
        ctx.fill();
      }

      // Render & update gently brushed snow puffs
      for (let i = puffs.length - 1; i >= 0; i--) {
        const p = puffs[i];
        p.x += p.vx;
        p.vx *= 0.96;
        p.y += p.vy;
        p.vy += 0.025;
        p.life -= 0.028;
        if (p.life <= 0) { puffs.splice(i, 1); continue; }
        ctx.fillStyle = `rgba(255, 255, 255, ${(p.life * 0.68).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }

      if (isSnowing || maxH > 0.08 || puffs.length > 0) {
        rafId = requestAnimationFrame(tick);
      } else {
        setSnowAccumActive(false);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [snowAccumActive, isSnowing]);

  useEffect(() => {
    const canvas = splashCanvasRef.current;
    const host = headerRef.current;
    if (!dripActive || !canvas || !host) return undefined;

    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    let rafId = 0;
    const splashes = [];
    const crowns = [];
    const edgeDroplets = [];

    const getPillRects = () => {
      const hr = host.getBoundingClientRect();
      const rects = [];
      for (const el of [tabsPillRef.current, metricsPillRef.current]) {
        if (!el) continue;
        const r = el.getBoundingClientRect();
        rects.push({
          left: r.left - hr.left,
          right: r.right - hr.left,
          top: 16,
          bottom: 16 + r.height,
          height: r.height,
          radius: r.height / 2,
        });
      }
      return rects;
    };

    const syncSize = () => {
      const r = host.getBoundingClientRect();
      canvas.width = Math.max(100, Math.round(r.width));
      canvas.height = Math.max(64, Math.round(r.height + 44));
    };
    syncSize();

    const spawnTopSplash = (rects) => {
      if (!rects.length) return;
      const box = rects[Math.random() < 0.42 ? 0 : Math.min(1, rects.length - 1)];
      const x = box.left + 8 + Math.random() * Math.max(12, box.right - box.left - 16);
      const y = box.top;
      // Most hits (~78%) absorb as a quiet water ripple crown; only ~22% emit a single tiny micro-splash
      crowns.push({ x, y, w: 1.5, life: 0.9 });
      if (Math.random() < 0.22 && splashes.length < 4) {
        splashes.push({
          x,
          y,
          vx: (Math.random() - 0.5) * 1.1,
          vy: -(0.75 + Math.random() * 0.75),
          r: 0.85 + Math.random() * 0.55,
          life: 0.85,
        });
      }
    };

    const spawnEdgeSlider = (rects, slow) => {
      if (!rects.length) return;
      const box = rects[Math.random() < 0.42 ? 0 : Math.min(1, rects.length - 1)];
      const minX = box.left + 12;
      const maxX = Math.max(minX + 4, box.right - 12);
      const startX = minX + Math.random() * (maxX - minX);
      const dir = Math.random() < 0.5 ? 1 : -1;
      edgeDroplets.push({
        box,
        phase: 'hang',
        x: startX,
        anchorY: box.bottom - 0.5,
        y: box.bottom - 0.5,
        driftX: dir * (0.025 + Math.random() * 0.03),
        stretchLen: 0.4,
        maxStretch: 3.6 + Math.random() * 1.8,
        stretchRate: slow ? 0.045 : (isHeavyRain ? 0.095 : 0.065),
        vy: 0,
        r: 0.65 + Math.random() * 0.25,
        maxR: 1.05 + Math.random() * 0.25,
        life: 1.0,
      });
    };

    const drawDropletBead = (x, y, r, alpha) => {
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(190, 226, 255, ${(alpha * 0.36).toFixed(2)})`;
      ctx.fill();
      ctx.lineWidth = 0.75;
      ctx.strokeStyle = `rgba(220, 240, 255, ${(alpha * 0.75).toFixed(2)})`;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x - r * 0.25, y - r * 0.25, Math.max(0.45, r * 0.42), 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 255, 255, ${(alpha * 0.90).toFixed(2)})`;
      ctx.fill();
      ctx.restore();
    };

    const drawStretchedTear = (x, anchorY, len, r, alpha, isAttached) => {
      ctx.save();
      if (isAttached) {
        // Delicate pendant meniscus: narrow pinched neck -> compact bulbous belly
        const bulbY = anchorY + len;
        const filletW = r * 1.2;
        const neckW = Math.max(0.25, r * 0.24);
        ctx.beginPath();
        ctx.moveTo(x - filletW, anchorY);
        ctx.bezierCurveTo(
          x - filletW * 0.7, anchorY + len * 0.22,
          x - neckW, anchorY + len * 0.38,
          x - neckW * 1.1, anchorY + len * 0.50
        );
        ctx.bezierCurveTo(
          x - r * 0.55, anchorY + len * 0.68,
          x - r, bulbY - r * 0.45,
          x - r, bulbY
        );
        ctx.arc(x, bulbY, r, Math.PI, 0, true);
        ctx.bezierCurveTo(
          x + r, bulbY - r * 0.45,
          x + r * 0.55, anchorY + len * 0.68,
          x + neckW * 1.1, anchorY + len * 0.50
        );
        ctx.bezierCurveTo(
          x + neckW, anchorY + len * 0.38,
          x + filletW * 0.7, anchorY + len * 0.22,
          x + filletW, anchorY
        );
        ctx.closePath();

        const grad = ctx.createRadialGradient(x - r * 0.25, bulbY - r * 0.2, 0.1, x, bulbY, r * 1.35);
        grad.addColorStop(0, `rgba(255, 255, 255, ${(alpha * 0.55).toFixed(2)})`);
        grad.addColorStop(0.55, `rgba(185, 222, 255, ${(alpha * 0.28).toFixed(2)})`);
        grad.addColorStop(1, `rgba(20, 45, 75, ${(alpha * 0.32).toFixed(2)})`);
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.lineWidth = 0.4;
        ctx.strokeStyle = `rgba(225, 242, 255, ${(alpha * 0.38).toFixed(2)})`;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(x - r * 0.28, bulbY - r * 0.15, Math.max(0.32, r * 0.32), 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 255, 255, ${(alpha * 0.88).toFixed(2)})`;
        ctx.fill();
      } else {
        // Falling droplet: subtle soft-edged water bead
        const dropH = Math.min(len, r * 1.25);
        const topY = anchorY - dropH;
        ctx.beginPath();
        ctx.moveTo(x, topY);
        ctx.bezierCurveTo(
          x + r * 0.42, topY + dropH * 0.45,
          x + r, anchorY - r * 0.25,
          x + r, anchorY
        );
        ctx.arc(x, anchorY, r, 0, Math.PI);
        ctx.bezierCurveTo(
          x - r, anchorY - r * 0.25,
          x - r * 0.42, topY + dropH * 0.45,
          x, topY
        );
        ctx.closePath();

        const grad = ctx.createRadialGradient(x - r * 0.25, anchorY - r * 0.15, 0.1, x, anchorY, r * 1.25);
        grad.addColorStop(0, `rgba(255, 255, 255, ${(alpha * 0.58).toFixed(2)})`);
        grad.addColorStop(0.6, `rgba(185, 222, 255, ${(alpha * 0.30).toFixed(2)})`);
        grad.addColorStop(1, `rgba(20, 45, 75, ${(alpha * 0.30).toFixed(2)})`);
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.lineWidth = 0.4;
        ctx.strokeStyle = `rgba(225, 242, 255, ${(alpha * 0.40).toFixed(2)})`;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(x - r * 0.26, anchorY - r * 0.10, Math.max(0.32, r * 0.32), 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 255, 255, ${(alpha * 0.90).toFixed(2)})`;
        ctx.fill();
      }
      ctx.restore();
    };

    const tick = () => {
      const now = Date.now();
      const stillPostDrip = !isRaining && now < postRainDripUntilRef.current;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const rects = getPillRects();
      if (isRaining && crowns.length < (isHeavyRain ? 8 : 5) && Math.random() < (isHeavyRain ? 0.22 : 0.12)) {
        spawnTopSplash(rects);
      }
      if ((isRaining || stillPostDrip) && edgeDroplets.length < (isHeavyRain ? 3 : 2) && Math.random() < (isRaining ? (isHeavyRain ? 0.035 : 0.02) : 0.012)) {
        spawnEdgeSlider(rects, !isRaining);
      }

      // Splash crowns on pill top edge
      for (let i = crowns.length - 1; i >= 0; i--) {
        const c = crowns[i];
        c.w += 0.45;
        c.life -= 0.08;
        if (c.life <= 0) { crowns.splice(i, 1); continue; }
        ctx.strokeStyle = `rgba(255, 255, 255, ${(c.life * 0.55).toFixed(2)})`;
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(c.x - c.w, c.y);
        ctx.quadraticCurveTo(c.x, c.y - 1.8 * c.life, c.x + c.w, c.y);
        ctx.stroke();
      }

      // Specular micro-splash beads
      for (let i = splashes.length - 1; i >= 0; i--) {
        const s = splashes[i];
        s.x += s.vx;
        s.y += s.vy;
        s.vy += 0.10;
        s.life -= 0.05;
        if (s.life <= 0 || s.y > h) { splashes.splice(i, 1); continue; }
        drawDropletBead(s.x, s.y, s.r, s.life);
      }

      // Pendant drop: slight slide -> elongating tear neck -> snap & fall as teardrop
      for (let i = edgeDroplets.length - 1; i >= 0; i--) {
        const d = edgeDroplets[i];
        if (d.phase === 'hang') {
          d.x += d.driftX;
          d.r = Math.min(d.maxR, d.r + 0.012);
          d.stretchLen += d.stretchRate;
          if (d.stretchLen >= d.maxStretch) {
            d.phase = 'fall';
            d.y = d.anchorY + d.stretchLen;
            d.vy = 0.35;
          } else {
            drawStretchedTear(d.x, d.anchorY, d.stretchLen, d.r, 0.92, true);
          }
        } else {
          d.y += d.vy;
          d.vy += 0.11;
          d.stretchLen = Math.max(d.r * 1.6, d.stretchLen * 0.94);
          d.life -= 0.024;
          if (d.life <= 0 || d.y > h) { edgeDroplets.splice(i, 1); continue; }
          drawStretchedTear(d.x, d.y, d.stretchLen, d.r, d.life, false);
        }
      }

      if (isRaining || stillPostDrip || splashes.length > 0 || edgeDroplets.length > 0) {
        rafId = requestAnimationFrame(tick);
      } else {
        setDripActive(false);
      }
      // Dependency includes isHeavyRain
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [dripActive, isRaining, isHeavyRain]);

  const rawHourlyList = Array.isArray(activeW.hourlyForecast) ? activeW.hourlyForecast : [];
  const fallbackHourly = [
    { time: 'Now', temp: tempVal },
    { time: '1 PM', temp: tempVal + 1 },
    { time: '2 PM', temp: tempVal + 1 },
    { time: '3 PM', temp: tempVal },
    { time: '4 PM', temp: Math.max(0, tempVal - 1) },
    { time: '5 PM', temp: Math.max(0, tempVal - 2) },
  ];
  const baseHourly = rawHourlyList.length > 0 ? rawHourlyList : fallbackHourly;
  const hourlyList = previewScene
    ? baseHourly.map((h) => ({ ...h, weatherCode: activeCode, isDay: activeIsDay }))
    : rawHourlyList;
  const dailyList = Array.isArray(activeW.dailyForecasts) ? activeW.dailyForecasts : [];

  // Global weekly min/max temperature range calculation for Apple range bars
  const weekLows = dailyList.map((d) => (typeof d.low === 'number' ? d.low : parseInt(d.low, 10) || 18));
  const weekHighs = dailyList.map((d) => (typeof d.high === 'number' ? d.high : parseInt(d.high, 10) || 32));
  const globalWeekMin = weekLows.length > 0 ? Math.min(...weekLows) : 18;
  const globalWeekMax = weekHighs.length > 0 ? Math.max(...weekHighs) : 34;
  const globalRange = Math.max(1, globalWeekMax - globalWeekMin);

  return (
    <div className={`ios-weather-surface ${activeIsDay ? 'is-day' : 'is-night'}`}>
      {/* 1. Dynamic Atmospheric Background (strictly isolated to this surface) */}
      <WeatherAtmosphere
        code={activeCode}
        isDay={activeIsDay}
        solarElevation={activeElev}
        cloudCover={activeCloud}
        windSpeed={activeW.windSpeed ?? 10}
        windDirectionDeg={activeW.windDirectionDeg ?? 45}
        twilightPhase={activeW.astronomy?.twilightPhase}
        lunar={activeLunar}
        precip={activePrecip}
        visibility={activeVisibility}
        temperature={previewScene && PREVIEW_SCENARIOS[previewScene]?.temp !== undefined ? PREVIEW_SCENARIOS[previewScene].temp : tempVal}
        forceHalo={Boolean(previewScene && PREVIEW_SCENARIOS[previewScene]?.forceHalo)}
        onRendererState={setAtmosphereState}
      />

      {/* Ephemeral Dev Preview Indicator Banner */}
      {previewScene && (
        <div className="weather-surface__preview-banner">
          <span className="weather-surface__preview-badge">Preview</span>
          <span className="weather-surface__preview-name">{PREVIEW_SCENARIOS[previewScene]?.label}</span>
          <button
            type="button"
            className="weather-surface__preview-reset"
            onClick={() => setPreviewScene(null)}
            title="Reset to live weather telemetry"
          >
            ✕ Exit
          </button>
        </div>
      )}

      {/* 2. Top Header Bar (< Weather, Companion Eyes, Options) */}
      <div className="weather-surface__topbar">
        <button
          type="button"
          className="weather-surface__back-btn"
          onClick={onBack}
          title="Back to Launcher"
          aria-label="Back to Launcher"
        >
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m15 18-6-6 6-6" />
          </svg>
          <span className="weather-surface__back-text">Weather</span>
        </button>

        <div className="weather-surface__eyes">
          <CompanionEyes
            size="sm"
            mood={companionMood}
            animationsEnabled={companionAnimations}
          />
        </div>

        <div className="weather-surface__options-wrap">
          <IosMenu
            open={showMenu}
            onOpenChange={setShowMenu}
            value={previewScene ?? 'live'}
            align="top-right"
            layoutId="weather-atmosphere-menu"
            width={214}
            maxHeight={220}
            ariaLabel="Atmosphere Preview & Options"
            triggerClassName="weather-surface__ios-trigger"
            menuClassName="weather-surface__ios-menu"
            triggerLabel={(
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <circle cx="5" cy="12" r="2" />
                <circle cx="12" cy="12" r="2" />
                <circle cx="19" cy="12" r="2" />
              </svg>
            )}
            options={[
              { value: 'live', label: 'Live Weather Data' },
              ...Object.entries(PREVIEW_SCENARIOS).map(([id, s]) => ({
                value: id,
                label: s.label,
              })),
              { value: '__refresh__', label: 'Refresh Telemetry' },
            ]}
            onSelect={(val) => {
              if (val === '__refresh__') {
                refresh();
              } else if (val === 'live') {
                setPreviewScene(null);
              } else {
                setPreviewScene(val);
              }
            }}
          />
        </div>
      </div>

      {/* 3. Hero Weather Section */}
      <div className="weather-surface__hero">
        <div className="weather-surface__hero-info">
          {/* Location row */}
          <div className="weather-surface__location-row">
            <svg
              width="11"
              height="11"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="weather-surface__pin-icon"
              aria-hidden="true"
            >
              <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
              <circle cx="12" cy="10" r="3" />
            </svg>
            <span className="weather-surface__city-name">{city}</span>
          </div>

          {/* Big Temperature */}
          <div className="weather-surface__temp-display">
            <span className="weather-surface__main-temp">{tempVal}°</span>
          </div>

          {/* Condition text */}
          <div className="weather-surface__condition-text">
            {displayCondition}
          </div>

          {/* High / Low Range */}
          <div className="weather-surface__hilo-text">
            <span>H: {highVal}°</span>
            <span className="weather-surface__hilo-sep">·</span>
            <span>L: {lowVal}°</span>
          </div>
        </div>

        {/* Right Celestial Emblem (Apple SF Symbol sun.max.fill / Real Moon / Fallback) */}
        <div className="weather-surface__hero-emblem">
          <WeatherCelestialEmblem
            code={activeCode}
            isDay={activeIsDay}
            lunar={activeLunar}
            size={74}
            atmosphereActive={atmosphereState.active}
          />
        </div>
      </div>

      {/* 4. Forecast Section (Hourly with Spline Curve OR 7-Day Range) */}
      <div className="weather-surface__forecast-section ios-weather-hourly ios-weather-daily">
        <div ref={headerRef} className="weather-surface__forecast-header" style={{ position: 'relative' }}>
          {dripActive && <canvas ref={splashCanvasRef} className="weather-surface__pill-fx" aria-hidden="true" />}
          {snowAccumActive && <canvas ref={snowCanvasRef} className="weather-surface__pill-fx" aria-hidden="true" />}
          <div ref={tabsPillRef} className={`weather-surface__tabs${snowCapVisible ? ' is-snow-frost' : ''}${snowCapMelting ? ' is-melting' : ''}`}>
            <button
              type="button"
              className={`weather-surface__tab-btn ${activeTab === 'hourly' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('hourly')}
            >
              {activeTab === 'hourly' && (
                <motion.div
                  layoutId="weather-tab-glider"
                  className="weather-surface__tab-glider"
                  transition={{ type: 'spring', stiffness: 500, damping: 35 }}
                />
              )}
              <span className="weather-surface__tab-text">Hourly</span>
            </button>
            <button
              type="button"
              className={`weather-surface__tab-btn ${activeTab === 'weekly' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('weekly')}
            >
              {activeTab === 'weekly' && (
                <motion.div
                  layoutId="weather-tab-glider"
                  className="weather-surface__tab-glider"
                  transition={{ type: 'spring', stiffness: 500, damping: 35 }}
                />
              )}
              <span className="weather-surface__tab-text">7 days</span>
            </button>
          </div>

          <div ref={metricsPillRef} className={`weather-surface__inline-metrics${snowCapVisible ? ' is-snow-frost' : ''}${snowCapMelting ? ' is-melting' : ''}`} aria-label="Current conditions">
            <span className="weather-surface__inline-metric" title={`Feels like ${feelsLikeVal}°`}>
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z" />
              </svg>
              <span>{feelsLikeVal}°</span>
            </span>
            <span className="weather-surface__inline-metric" title={`Humidity ${humidityVal}%`}>
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" />
              </svg>
              <span>{humidityVal}%</span>
            </span>
            <span className="weather-surface__inline-metric" title={`Wind ${windVal}`}>
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M17.7 7.7A2.5 2.5 0 0 1 19 12H2" />
                <path d="M19.7 15.3A2.5 2.5 0 0 1 18 19H2" />
                <path d="M14 5a2 2 0 0 0-2 2h10" />
              </svg>
              <span>{String(windVal || '').replace(/\s*(North|South|East|West|NE|NW|SE|SW)$/i, (m) => ` ${m.trim().slice(0, 1).toUpperCase()}`)}</span>
            </span>
            <span className="weather-surface__inline-metric" title={`Rain ${rainVal}%`}>
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M23 12a11.05 11.05 0 0 0-22 0zm-5 7a3 3 0 0 1-6 0v-7" />
              </svg>
              <span>{rainVal}%</span>
            </span>
          </div>

          <span className="weather-surface__forecast-subtitle">
            {activeTab === 'hourly' ? 'Next 6h' : 'Next 7d'}
          </span>
        </div>

        {/* Height-locked Forecast Body Container with smooth crossfade */}
        <div className="weather-surface__forecast-body">
          <AnimatePresence mode="wait">
            {activeTab === 'hourly' ? (
              <motion.div
                key="hourly"
                initial={{ opacity: 0, y: 3 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -3 }}
                transition={{ duration: 0.16 }}
                className="weather-surface__tab-content"
              >
                <WeatherSplineCurve hourlyData={hourlyList} />
              </motion.div>
            ) : (
              <motion.div
                key="weekly"
                initial={{ opacity: 0, y: 3 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -3 }}
                transition={{ duration: 0.16 }}
                className="weather-surface__tab-content"
              >
                <div className="weather-surface__weekly-strip">
                  {(dailyList.length > 0 ? dailyList.slice(0, 7) : []).map((day, idx) => {
                    const dLow = typeof day.low === 'number' ? day.low : parseInt(day.low, 10) || globalWeekMin;
                    const dHigh = typeof day.high === 'number' ? day.high : parseInt(day.high, 10) || globalWeekMax;
                    const topPercent = Math.max(0, Math.min(80, (1 - (dHigh - globalWeekMin) / globalRange) * 100));
                    const bottomPercent = Math.max(0, Math.min(80, ((dLow - globalWeekMin) / globalRange) * 100));

                    return (
                      <div key={idx} className="weather-surface__weekly-col">
                        <span className="weather-surface__weekly-day">{day.day}</span>
                        <div className="weather-surface__weekly-icon-wrap">
                          <IOSWeatherIcon
                            code={day.weatherCode ?? (day.condition?.toLowerCase().includes('rain') ? 61 : 0)}
                            isDay
                            size={18}
                          />
                        </div>
                        <span className="weather-surface__weekly-hi">{Math.round(dHigh)}°</span>
                        {/* Apple Vertical Range Bar */}
                        <div className="weather-surface__weekly-bar-track">
                          <div
                            className="weather-surface__weekly-bar-fill"
                            style={{
                              top: `${topPercent}%`,
                              bottom: `${bottomPercent}%`,
                            }}
                          />
                        </div>
                        <span className="weather-surface__weekly-lo">{Math.round(dLow)}°</span>
                      </div>
                    );
                  })}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* 5. Discreet Source Attribution & Status */}
      <div className="weather-surface__attribution-row">
        <span>{activeW.sourceAttribution || (activeW.provider === 'msn_foreca' ? 'Microsoft Weather / Foreca' : 'Open-Meteo')}</span>
        <span className="weather-surface__attribution-dot">·</span>
        <span>{activeW.isStale ? 'Cached' : 'Live'}</span>
      </div>
    </div>
  );
}
