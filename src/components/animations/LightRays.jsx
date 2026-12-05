'use client';

import { useEffect, useRef, useState } from 'react';
import { LOOK, PRESETS } from './LightRaysPresets';
import './LightRays.css';

const PIXEL_BUDGET = 2.4e6;
const MAX_PULSES = 4;

const ORIGINS = {
  'top-left': { anchor: [0, -0.2], dir: [0, 1] },
  'top-center': { anchor: [0.5, -0.2], dir: [0, 1] },
  'top-right': { anchor: [1, -0.2], dir: [0, 1] },
  left: { anchor: [-0.2, 0.5], dir: [1, 0] },
  right: { anchor: [1.2, 0.5], dir: [-1, 0] },
  'bottom-left': { anchor: [0, 1.2], dir: [0, -1] },
  'bottom-center': { anchor: [0.5, 1.2], dir: [0, -1] },
  'bottom-right': { anchor: [1, 1.2], dir: [0, -1] }
};

const VERTEX = `#version 300 es
const vec2 corners[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
void main() {
  gl_Position = vec4(corners[gl_VertexID], 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform float uScale;
uniform float uTime;
uniform vec2 uSource;
uniform vec2 uAim;
uniform float uReach;
uniform vec3 uColor;
uniform float uSpread;
uniform float uLength;
uniform float uFade;
uniform float uSaturation;
uniform float uPulsating;
uniform float uNoise;
uniform float uDistortion;
uniform float uDensity;
uniform float uSharpness;
uniform float uGlow;
uniform float uHaze;
uniform float uAtmosphere;
uniform float uIntensity;
uniform vec4 uShadow;
uniform vec4 uPulses[${MAX_PULSES}];
uniform vec2 uIntro;
uniform float uLight;
uniform float uOpacity;
uniform vec4 uBands;
uniform vec4 uVoicesA;
uniform vec2 uVoicesB;
out vec4 fragColor;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), w.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), w.x), w.y);
}

float shape(float strength, float width) {
  float edge = max(mix(0.5, 0.08, uSharpness), width);
  return mix(strength, smoothstep(0.62 - edge, 0.62 + edge, strength), uSharpness);
}

void main() {
  vec2 coord = vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y) / uScale;
  vec2 delta = coord - uSource;
  float distance = length(delta);
  vec2 dir = delta / max(distance, 1e-4);
  float cosAngle = dot(dir, uAim);
  float angle = cosAngle + uDistortion * sin(uTime * 2.0 + distance * 0.02) * 0.2;
  float slope = fwidth(angle);
  float depth = distance / uReach;

  float source = exp(-depth * depth * 22.0) * 0.95 + exp(-depth * 6.0) * 0.25;
  float glowLight = uGlow * source * smoothstep(-0.2, 0.6, cosAngle);
  float spread = pow(max(angle, 0.0), 1.0 / uSpread);
  float lengthFalloff = clamp(1.0 - distance / (uReach * uLength), 0.0, 1.0);
  float fadeLinear = clamp(1.0 - distance / (uReach * uFade), 0.0, 1.0);
  float fadeFalloff = smoothstep(0.0, 1.0, fadeLinear);
  float envelope = spread * lengthFalloff * fadeFalloff;
  float reveal = uIntensity * uIntro.y * (1.0 - smoothstep(uIntro.x - 0.35, uIntro.x, depth));
  if ((envelope * 1.6 + glowLight) * reveal < 0.0015) {
    fragColor = vec4(0.0);
    return;
  }

  float phaseA = angle * 36.2214 * uDensity + uTime * 1.5;
  float phaseB = -angle * 21.11349 * uDensity + uTime * 1.5;
  float phaseC = angle * 22.3991 * uDensity + uTime * 1.1;
  float phaseD = -angle * 18.0234 * uDensity + uTime * 1.1;
  float strengthA = clamp(0.52 + 0.24 * sin(phaseA) + 0.24 * cos(phaseB), 0.0, 1.0);
  float strengthB = clamp(0.52 + 0.24 * sin(phaseC) + 0.24 * cos(phaseD), 0.0, 1.0);
  float widthA = abs(0.24 * 36.2214 * cos(phaseA) + 0.24 * 21.11349 * sin(phaseB)) * uDensity * slope;
  float widthB = abs(0.24 * 22.3991 * cos(phaseC) + 0.24 * 18.0234 * sin(phaseD)) * uDensity * slope;
  float pulseA = uPulsating > 0.5 ? 0.8 + 0.2 * sin(uTime * 4.5) : 1.0;
  float pulseB = uPulsating > 0.5 ? 0.8 + 0.2 * sin(uTime * 3.3) : 1.0;

  // Luminous beam shafts floating atop a delicate atmospheric mist:
  float beamShafts = envelope * (0.50 * shape(strengthA, widthA) * pulseA + 0.42 * shape(strengthB, widthB) * pulseB);
  float ambientWash = envelope * 0.025; // Crisp dark gaps between rays, zero center fog
  float rayLight = ambientWash + beamShafts;

  // Concert Multi-Tone Beam Rig (Universal Continuous Per-Ray Frequency Split):
  // Signed angular offset relative to spotlight aiming axis (-PI to +PI)
  float around = atan(uAim.x * dir.y - uAim.y * dir.x, cosAngle);
  float spreadNorm = max(uSpread * 0.72, 0.12);
  float normAngle = abs(around) / spreadNorm;

  // Harmonically assign individual ray fingers to specific frequency bands:
  // uBands.x: Sub-bass & drum kicks (outer flanks and rhythmic bass rays)
  // uBands.y: Low-mids, bass guitars, warm body
  // uBands.z: Guitars, piano chords, lead vocals, central solos
  // uBands.w: High cymbals, acoustic transients, sparkle
  float rayCoord = (around / spreadNorm) * (uDensity * 5.5);

  float wSub = 0.50 * (1.0 + sin(rayCoord * 1.0 + 0.0)) * smoothstep(0.08, 0.68, normAngle);
  float wLowMid = 0.50 * (1.0 + sin(rayCoord * 2.0 + 1.57));
  float wVocals = 0.50 * (1.0 + cos(rayCoord * 3.0)) * (0.45 + 0.55 * exp(-pow(normAngle * 1.35, 2.0)));
  float wHighs = 0.45 * (1.0 + cos(rayCoord * 4.0 + 3.14159)) * (0.6 + 0.4 * sin(phaseC));

  float sumW = max(wSub + wLowMid + wVocals + wHighs, 1e-4);

  // Composite audio energy balanced across rhythm + melody + highs:
  float compositeAudio = (uBands.x * 0.26 + uBands.y * 0.24 + uBands.z * 0.32 + uBands.w * 0.18);
  float sharedTone = mix(0.42, 1.16, compositeAudio);

  // Per-instrument tone modulations:
  float tSub = mix(0.35, 1.30, uBands.x);
  float tLowMid = mix(0.38, 1.22, uBands.y);
  float tVocals = mix(0.42, 1.34, uBands.z);
  float tHighs = mix(0.34, 1.24, uBands.w);

  float distinctTone = (wSub * tSub + wLowMid * tLowMid + wVocals * tVocals + wHighs * tHighs) / sumW;

  // 72% distinct per-ray instrument articulation + 28% cohesive ambient stage wash:
  float finalTone = mix(sharedTone, distinctTone, 0.72);

  // Polyphonic Coolest-Channel Transient Routing (6 independent ray-finger voices):
  // Keeps normal 90% behavior intact while routing rapid back-to-back hits to cooled-down rays.
  float sv0 = pow(0.5 + 0.5 * cos(rayCoord * 0.55 - 0.0000), 3.0);
  float sv1 = pow(0.5 + 0.5 * cos(rayCoord * 0.55 - 1.0472), 3.0);
  float sv2 = pow(0.5 + 0.5 * cos(rayCoord * 0.55 - 2.0944), 3.0);
  float sv3 = pow(0.5 + 0.5 * cos(rayCoord * 0.55 - 3.1416), 3.0);
  float sv4 = pow(0.5 + 0.5 * cos(rayCoord * 0.55 - 4.1888), 3.0);
  float sv5 = pow(0.5 + 0.5 * cos(rayCoord * 0.55 - 5.2360), 3.0);
  float svSum = max(sv0 + sv1 + sv2 + sv3 + sv4 + sv5, 1e-4);
  float voiceBoost = (
    sv0 * uVoicesA.x +
    sv1 * uVoicesA.y +
    sv2 * uVoicesA.z +
    sv3 * uVoicesA.w +
    sv4 * uVoicesB.x +
    sv5 * uVoicesB.y
  ) / svSum;

  rayLight *= finalTone * (0.94 + voiceBoost * 0.48);

  if (uHaze > 0.0) {
    vec2 drift = vec2(around * 2.2 + uTime * 0.035, depth * 2.6 - uTime * 0.11);
    float fog = 0.65 * valueNoise(drift * vec2(3.0, 1.0)) + 0.35 * valueNoise(drift * vec2(7.0, 2.3) + 4.1);
    rayLight *= mix(1.0, 0.25 + 1.2 * fog, uHaze);
  }

  if (uShadow.z > 0.0) {
    vec2 toCursor = uShadow.xy - uSource;
    float cursorDistance = length(toCursor);
    float along = dot(delta, toCursor) / max(cursorDistance * cursorDistance, 1e-4);
    float side = abs(delta.x * toCursor.y - delta.y * toCursor.x) / max(cursorDistance, 1e-4);
    float trail = max(along - 1.0, 0.0);
    float width = uShadow.w * along + 0.22 * trail * cursorDistance;
    float behind = smoothstep(0.97, 1.25, along) * exp(-trail * 1.1);
    float shade = (1.0 - smoothstep(width * 0.3, width * 1.6, side)) * behind;
    rayLight *= 1.0 - uShadow.z * 0.62 * shade;
  }

  float boost = 0.0;
  for (int i = 0; i < ${MAX_PULSES}; i++) {
    vec4 wave = uPulses[i];
    if (wave.z <= 0.0) continue;
    float x = (depth - wave.x) / wave.y;
    boost += wave.z * exp(-x * x);
  }
  float light = (rayLight * (1.0 + boost) + glowLight) * reveal;

  if (uNoise > 0.0 || uBands.w > 0.05) {
    float n = fract(sin(dot(coord * 0.02 + uTime * 0.1, vec2(12.9898, 78.233))) * 43758.5453123);
    float noiseStrength = max(uNoise, uBands.w * 0.07);
    light *= 1.0 - noiseStrength + noiseStrength * n;
  }

  float near = clamp(1.2 - distance / (uResolution.y / uScale), 0.0, 1.0);
  vec3 tint = mix(vec3(0.9), vec3(0.1, 0.3, 0.5) + near * vec3(0.8, 0.6, 0.5), uAtmosphere);
  float gray = dot(tint, vec3(0.299, 0.587, 0.114));
  vec3 beamColor = mix(uColor, vec3(1.0), 0.38 * smoothstep(0.35, 0.85, light));
  vec3 hue = max(mix(vec3(gray), tint, uSaturation), 0.0) * beamColor;

  float grain = (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
  if (uLight > 0.5) {
    vec3 color = hue * light;
    float energy = max(color.r, max(color.g, color.b));
    vec3 tone = clamp(1.0 - (1.0 - hue / max(max(hue.r, max(hue.g, hue.b)), 1e-4)) * 1.8, 0.0, 1.0);
    float warm = clamp((min(tone.r, tone.g) - tone.b) * 2.0, 0.0, 1.0);
    vec3 ink = tone * (mix(0.66, 0.94, warm) - 0.1 * smoothstep(0.4, 1.2, energy));
    float density = clamp(0.82 * (1.0 - exp(-1.5 * energy * energy)) * uOpacity + grain, 0.0, 1.0);
    fragColor = vec4(ink * density, density);
    return;
  }
  float level = light < 0.75 ? light : 0.75 + 0.25 * (1.0 - exp(-(light - 0.75) / 0.25));
  float top = max(hue.r, max(hue.g, hue.b));
  hue = mix(hue, vec3(top), smoothstep(0.8, 1.0, level) * 0.45);
  vec3 shown = clamp(hue * level, 0.0, 1.0) * level;
  fragColor = vec4(clamp(shown + grain, 0.0, level) * uOpacity, level * uOpacity);
}`;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const parseColor = value => {
  const text = String(value || '').trim();
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const full = hex[1].length === 3 ? hex[1].replace(/./g, digit => digit + digit) : hex[1];
    return [0, 2, 4].map(index => parseInt(full.slice(index, index + 2), 16) / 255);
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(text);
  if (rgb) return [rgb[1], rgb[2], rgb[3]].map(channel => clamp(parseFloat(channel) / 255, 0, 1));
  return null;
};

const compile = (gl, type, source) => {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.error(gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
};

const link = gl => {
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
  const program = vertex && fragment ? gl.createProgram() : null;
  if (!vertex || !fragment || !program) {
    if (vertex) gl.deleteShader(vertex);
    if (fragment) gl.deleteShader(fragment);
    return null;
  }
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error(gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  const uniforms = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let index = 0; index < count; index++) {
    const info = gl.getActiveUniform(program, index);
    if (info) uniforms[info.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(program, info.name);
  }
  return { program, uniforms };
};

const smoother = t => {
  const x = clamp(t, 0, 1);
  return x * x * x * (x * (x * 6 - 15) + 10);
};

const CoreLightRays = ({
  raysOrigin = 'top-center',
  raysColor = '#ffffff',
  raysSpeed = 1,
  lightSpread = 0.5,
  rayLength = 3,
  rayDensity = 1,
  tilt = 0,
  raySharpness = 0.35,
  glow = 0.6,
  haze = 0.25,
  atmosphere = 1,
  intensity = 1,
  pulsating = false,
  fadeDistance = 1,
  saturation = 1,
  followMouse = true,
  mouseInfluence = 0.1,
  cursorShadow = true,
  clickPulse = true,
  noiseAmount = 0,
  distortion = 0,
  intro = true,
  lightMode = false,
  opacity = 1,
  maxDevicePixelRatio = 2,
  bands = [0.25, 0.25, 0.28, 0.1],
  className = '',
  style
}) => {
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const wakeRef = useRef(null);
  const [generation, setGeneration] = useState(0);

  const settings = {
    origin: ORIGINS[raysOrigin] || ORIGINS['top-center'],
    color: parseColor(raysColor) || [1, 1, 1],
    speed: Math.max(0, raysSpeed),
    spread: Math.max(0.001, lightSpread),
    length: Math.max(0.01, rayLength),
    density: clamp(rayDensity, 0.1, 6),
    tilt: (clamp(tilt, -90, 90) * Math.PI) / 180,
    sharpness: clamp(raySharpness, 0, 1),
    glow: Math.max(0, glow),
    haze: clamp(haze, 0, 1),
    atmosphere: clamp(atmosphere, 0, 1),
    intensity: Math.max(0, intensity),
    pulsating,
    fade: Math.max(0.01, fadeDistance),
    saturation: Math.max(0, saturation),
    follow: followMouse,
    influence: clamp(mouseInfluence, 0, 1),
    cursorShadow,
    clickPulse,
    noise: clamp(noiseAmount, 0, 1),
    distortion,
    intro,
    light: lightMode,
    opacity: clamp(opacity, 0, 1),
    maxRatio: clamp(maxDevicePixelRatio, 0.5, 3),
    bands: Array.isArray(bands) && bands.length === 4 ? bands : [0.25, 0.25, 0.28, 0.1]
  };
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    wakeRef.current?.();
  });

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance'
    });
    const shader = gl ? link(gl) : null;
    if (!gl || !shader) return;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const vao = gl.createVertexArray();
    const size = { width: 1, height: 1, ratio: 1 };
    const pointer = { x: 0.5, y: 0.5, inside: false, seen: false };
    const aim = { x: 0.5, y: 0.5 };
    const shade = { x: 0.5, y: 0.5, presence: 0 };
    const pulses = [];
    const pulseData = new Float32Array(MAX_PULSES * 4);
    let time = 0;
    let opening = settingsRef.current.intro && !reduced && generation === 0 ? 0 : 1;
    let smoothTilt = settingsRef.current.tilt;
    let smoothIntensity = settingsRef.current.intensity;
    let smoothLength = settingsRef.current.length;
    let smoothSpread = settingsRef.current.spread;
    let smoothSwayAmp = 0.028;
    let motorizedPhase = 0;
    const smoothBands = new Float32Array([0.25, 0.25, 0.28, 0.1]);
    const voiceSlots = new Float32Array(6);
    let lastVoiceTriggerAt = 0;
    let voiceFlip = 0;
    let raf = 0;
    let last = 0;
    let visible = true;
    let pageVisible = document.visibilityState !== 'hidden';
    let lost = false;

    let resizePending = false;
    const applyResize = () => {
      const s = settingsRef.current;
      const rect = container.getBoundingClientRect();
      const cssWidth = Math.max(1, rect.width);
      const cssHeight = Math.max(1, rect.height);
      const detail = s.density * (0.35 + 0.65 * s.sharpness);
      const sampling = Math.max(clamp(0.35 + 0.3 * detail, 0.5, 2), s.noise > 0 ? 1 : 0);
      const ratio = Math.min(
        window.devicePixelRatio || 1,
        s.maxRatio,
        sampling,
        Math.sqrt(PIXEL_BUDGET / (cssWidth * cssHeight))
      );
      const width = Math.max(1, Math.round(cssWidth * ratio));
      const height = Math.max(1, Math.round(cssHeight * ratio));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      size.width = cssWidth;
      size.height = cssHeight;
      size.ratio = width / cssWidth;
    };

    const resize = () => {
      resizePending = true;
      wake();
    };

    const frame = now => {
      raf = 0;
      if (resizePending) {
        resizePending = false;
        applyResize();
      }
      if (lost) return;
      const s = settingsRef.current;
      const dt = clamp((now - last) / 1000 || 0, 0, 0.05);
      last = Math.max(last, now);
      time += dt * s.speed * (reduced ? 0.35 : 1);
      if (opening < 1) opening = Math.min(1, opening + dt / 1.8);

      const steer = 1 - Math.exp(-dt / 0.2);
      const aimX = s.follow && pointer.seen ? pointer.x : 0.5;
      const aimY = s.follow && pointer.seen ? pointer.y : 0.5;
      aim.x += (aimX - aim.x) * steer;
      aim.y += (aimY - aim.y) * steer;
      const glide = 1 - Math.exp(-dt / 0.08);
      shade.x += (pointer.x - shade.x) * glide;
      shade.y += (pointer.y - shade.y) * glide;
      const shading = pointer.inside && s.cursorShadow && !reduced;
      shade.presence += ((shading ? 1 : 0) - shade.presence) * (1 - Math.exp(-dt / (shading ? 0.25 : 0.5)));

      for (let index = pulses.length - 1; index >= 0; index--) {
        pulses[index].age += dt;
        if (pulses[index].age >= 2) pulses.splice(index, 1);
      }
      pulseData.fill(0);
      pulses.forEach((pulse, index) => {
        const t = pulse.age;
        pulseData[index * 4] = 0.05 + t * 1.05;
        pulseData[index * 4 + 1] = 0.14 + t * 0.14;
        pulseData[index * 4 + 2] = 0.9 * smoother(t / 0.15) * (1 - smoother(t / 2));
      });

      const width = size.width;
      const height = size.height;
      const sourceX = s.origin.anchor[0] * width;
      const sourceY = s.origin.anchor[1] * height;

      // DMX Stage moving-head dimmer curves:
      // Fast attack (35ms) for punchy transient kicks.
      // Dynamic release: sub-bass/drums (i === 0) release rapidly (85ms) into an acoustic trough
      // so rapid consecutive beats ("dum dum dum") strike with equal power, while vocals (i === 2) breathe smoothly (160ms).
      const targetBands = s.bands || [0.25, 0.25, 0.28, 0.1];
      let maxDelta = 0;
      let domBand = 2;
      for (let i = 0; i < 4; i++) {
        const target = targetBands[i] ?? 0.25;
        const delta = target - smoothBands[i];
        if (delta > maxDelta) {
          maxDelta = delta;
          domBand = i;
        }
        const decayTau = i === 0 ? 0.085 : i === 1 ? 0.10 : i === 2 ? 0.115 : 0.085;
        const rate = target > smoothBands[i] ? (1 - Math.exp(-dt / 0.035)) : (1 - Math.exp(-dt / decayTau));
        smoothBands[i] += (target - smoothBands[i]) * rate;
      }

      // Coolest-channel transient routing:
      // Only routes to the coolest slot when the natural slot hasn't cooled down yet (> 0.56).
      const vDecay = Math.exp(-dt / 0.17);
      for (let i = 0; i < 6; i++) voiceSlots[i] *= vDecay;
      if (maxDelta > 0.085 && (now - lastVoiceTriggerAt) > 80) {
        const preferredPairs = [[0, 5], [1, 4], [2, 3], [3, 1]];
        const pair = preferredPairs[domBand] || [2, 3];
        let chosen = pair[voiceFlip % 2];
        voiceFlip++;
        if (voiceSlots[chosen] > 0.56) {
          let coolestIdx = 0;
          for (let i = 1; i < 6; i++) {
            if (voiceSlots[i] < voiceSlots[coolestIdx]) coolestIdx = i;
          }
          chosen = coolestIdx;
        }
        voiceSlots[chosen] = Math.min(1.0, Math.max(voiceSlots[chosen], 0.58 + maxDelta * 1.9));
        lastVoiceTriggerAt = now;
      }

      // Silky smooth concert stage lighting interpolation (eliminates twitching/shaking)
      const tiltT = 1 - Math.exp(-dt / 0.6);
      smoothTilt += (s.tilt - smoothTilt) * tiltT;

      const dynT = 1 - Math.exp(-dt / 0.12);
      smoothIntensity += (s.intensity - smoothIntensity) * dynT;
      smoothLength += (s.length - smoothLength) * dynT;

      // Motorized continuous concert stage gimbal sweep:
      // Advances with constant phase speed (zero jerking, zero step changes)
      if (!s.paused && !reduced) {
        motorizedPhase += dt * 0.40; // ~15.7s full smooth sinusoidal cycle
      }
      const targetSwayAmp = 0.026 + (smoothBands[2] || 0) * 0.022;
      smoothSwayAmp += (targetSwayAmp - smoothSwayAmp) * (1 - Math.exp(-dt / 0.35));
      const gimbalSway = Math.sin(motorizedPhase) * smoothSwayAmp;

      const effectiveAngle = smoothTilt + gimbalSway;
      const effectiveCos = Math.cos(effectiveAngle);
      const effectiveSin = Math.sin(effectiveAngle);
      let dirX = s.origin.dir[0] * effectiveCos - s.origin.dir[1] * effectiveSin;
      let dirY = s.origin.dir[0] * effectiveSin + s.origin.dir[1] * effectiveCos;

      const spreadTarget = s.spread * (1.0 + smoothBands[0] * 0.08);
      smoothSpread += (spreadTarget - smoothSpread) * (1 - Math.exp(-dt / 0.20));
      if (s.follow && s.influence > 0) {
        const mx = aim.x * width - sourceX;
        const my = aim.y * height - sourceY;
        const ml = Math.hypot(mx, my) || 1;
        const bx = dirX + (mx / ml - dirX) * s.influence;
        const by = dirY + (my / ml - dirY) * s.influence;
        const bl = Math.hypot(bx, by) || 1;
        dirX = bx / bl;
        dirY = by / bl;
      }
      const eased = 1 - Math.pow(1 - opening, 3);

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(shader.program);
      gl.bindVertexArray(vao);
      const u = shader.uniforms;
      gl.uniform2f(u.uResolution, canvas.width, canvas.height);
      gl.uniform1f(u.uScale, size.ratio);
      gl.uniform1f(u.uTime, time);
      gl.uniform2f(u.uSource, sourceX, sourceY);
      gl.uniform2f(u.uAim, dirX, dirY);
      const diagonal = Math.hypot(width, height);
      gl.uniform1f(u.uReach, diagonal * 1.35);
      gl.uniform3f(u.uColor, s.color[0], s.color[1], s.color[2]);
      gl.uniform1f(u.uSpread, smoothSpread);
      gl.uniform1f(u.uLength, smoothLength);
      gl.uniform1f(u.uFade, s.fade);
      gl.uniform1f(u.uSaturation, s.saturation);
      gl.uniform1f(u.uPulsating, s.pulsating ? 1 : 0);
      gl.uniform1f(u.uNoise, s.noise);
      gl.uniform1f(u.uDistortion, s.distortion);
      gl.uniform1f(u.uDensity, s.density);
      gl.uniform1f(u.uSharpness, s.sharpness);
      gl.uniform1f(u.uGlow, s.glow);
      gl.uniform1f(u.uHaze, s.haze);
      gl.uniform1f(u.uAtmosphere, s.atmosphere);
      gl.uniform1f(u.uIntensity, smoothIntensity * eased);
      gl.uniform4f(u.uShadow, shade.x * width, shade.y * height, shade.presence, 16);
      gl.uniform4fv(u.uPulses, pulseData);
      gl.uniform2f(u.uIntro, eased * 3.5, smoother(opening / 0.5));
      gl.uniform1f(u.uLight, s.light ? 1 : 0);
      gl.uniform4f(u.uBands, smoothBands[0], smoothBands[1], smoothBands[2], smoothBands[3]);
      gl.uniform4f(u.uVoicesA, voiceSlots[0], voiceSlots[1], voiceSlots[2], voiceSlots[3]);
      gl.uniform2f(u.uVoicesB, voiceSlots[4], voiceSlots[5]);
      gl.uniform1f(u.uOpacity, s.opacity);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      const settling =
        Math.abs(aim.x - aimX) > 1e-4 ||
        Math.abs(aim.y - aimY) > 1e-4 ||
        (shade.presence > 1e-3 && Math.abs(shade.x - pointer.x) + Math.abs(shade.y - pointer.y) > 1e-4) ||
        Math.abs((shading ? 1 : 0) - shade.presence) > 1e-3 ||
        pulses.length > 0;
      const busy = s.speed > 0 || opening < 1 || settling;
      if (busy && visible && pageVisible) raf = requestAnimationFrame(frame);
    };

    const wake = () => {
      if (raf || lost || !visible || !pageVisible) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };
    wakeRef.current = () => {
      resize();
      wake();
    };

    const locate = event => {
      const rect = container.getBoundingClientRect();
      return {
        x: (event.clientX - rect.left) / Math.max(1, rect.width),
        y: (event.clientY - rect.top) / Math.max(1, rect.height),
        inside:
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom
      };
    };

    const onPointerMove = event => {
      const spot = locate(event);
      if (!pointer.inside && spot.inside) {
        shade.x = spot.x;
        shade.y = spot.y;
      }
      pointer.x = spot.x;
      pointer.y = spot.y;
      pointer.inside = spot.inside;
      pointer.seen = true;
      wake();
    };
    const onPointerDown = event => {
      const s = settingsRef.current;
      const spot = locate(event);
      if (!spot.inside || !s.clickPulse || reduced) return;
      pulses.push({ age: 0 });
      if (pulses.length > MAX_PULSES) pulses.shift();
      wake();
    };
    const onLeave = () => {
      pointer.inside = false;
      wake();
    };
    const onPointerUp = event => {
      if (event.pointerType !== 'mouse') onLeave();
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('pointercancel', onPointerUp, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);

    const onLost = event => {
      event.preventDefault();
      lost = true;
      cancelAnimationFrame(raf);
      raf = 0;
    };
    const onRestored = () => setGeneration(value => value + 1);
    canvas.addEventListener('webglcontextlost', onLost);
    canvas.addEventListener('webglcontextrestored', onRestored);

    const resizeObserver = new ResizeObserver(() => {
      resize();
      wake();
    });
    resizeObserver.observe(container);

    const intersection = new IntersectionObserver(entries => {
      visible = entries.some(entry => entry.isIntersecting);
      wake();
    });
    intersection.observe(container);

    const onVisibility = () => {
      pageVisible = document.visibilityState !== 'hidden';
      wake();
    };
    document.addEventListener('visibilitychange', onVisibility);

    resize();
    wake();

    return () => {
      cancelAnimationFrame(raf);
      wakeRef.current = null;
      resizeObserver.disconnect();
      intersection.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      document.removeEventListener('visibilitychange', onVisibility);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      if (!gl.isContextLost()) {
        gl.deleteVertexArray(vao);
        gl.deleteProgram(shader.program);
      }
    };
  }, [generation]);

  return (
    <div ref={containerRef} className={`light-rays${className ? ` ${className}` : ''}`} style={style}>
      <canvas ref={canvasRef} className="light-rays__canvas" aria-hidden="true" />
    </div>
  );
};

function ensureLuminousColor(col) {
  if (!col) return '#ffffff';
  const text = String(col).trim();
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const full = hex[1].length === 3 ? hex[1].replace(/./g, d => d + d) : hex[1];
    let r = parseInt(full.slice(0, 2), 16) / 255;
    let g = parseInt(full.slice(2, 4), 16) / 255;
    let b = parseInt(full.slice(4, 6), 16) / 255;
    const maxVal = Math.max(r, g, b);
    if (maxVal < 0.35) {
      const factor = 0.90 / Math.max(maxVal, 0.05);
      r = Math.min(1, r * factor);
      g = Math.min(1, g * factor);
      b = Math.min(1, b * factor);
      return `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;
    }
  }
  return col;
}

export default function LightRays({
  color,
  speed = 1,
  paused = false,
  beatPulse = 0,
  bloomPulse = 0,
  melodyPulse = 0,
  bands = [0.25, 0.25, 0.28, 0.1],
  preset = 'spotlight',
  className = '',
  style = {},
  ...overrides
}) {
  const presetKey = (preset || 'spotlight').toLowerCase();
  const pConfig = PRESETS[presetKey] || {};
  const base = { ...LOOK, ...pConfig };

  const effectiveColor = ensureLuminousColor(color || base.raysColor || '#ffffff');
  // Dynamic concert music reactivity (drums/bass + melodic/piano phrases):
  // 1. Intensity swells with live music pulse, drops, and melodic phrasing
  const effectiveIntensity = (base.intensity ?? 1.35) * (1.0 + (beatPulse || 0) * 0.30 + (bloomPulse || 0) * 0.18 + (melodyPulse || 0) * 0.24);
  // 2. Beams stretch deeper down the screen on musical peaks & chord swells
  const effectiveLength = (base.rayLength ?? 3.5) * (1.0 + (beatPulse || 0) * 0.18 + (melodyPulse || 0) * 0.14);
  // 3. Glow breathes naturally with musical presence
  const effectiveGlow = (base.glow ?? 0.60) * (1.0 + (beatPulse || 0) * 0.22 + (melodyPulse || 0) * 0.18);
  // 4. Ray speed flows steadily without transient speed spikes
  const effectiveSpeed = paused ? 0 : (base.raysSpeed ?? 0.85) * (speed || 1);
  // 5. Preset tilt remains anchored, motorized gimbal handles the continuous smooth sweep
  const effectiveTilt = base.tilt ?? 0;

  return (
    <CoreLightRays
      {...base}
      {...overrides}
      raysColor={effectiveColor}
      intensity={effectiveIntensity}
      rayLength={effectiveLength}
      glow={effectiveGlow}
      lightSpread={base.lightSpread}
      rayDensity={base.rayDensity}
      raySharpness={base.raySharpness}
      raysSpeed={effectiveSpeed}
      tilt={effectiveTilt}
      pulsating={base.pulsating || false}
      bands={bands}
      className={className}
      style={style}
    />
  );
}
