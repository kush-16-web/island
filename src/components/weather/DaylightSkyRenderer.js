import { Renderer, Program, Mesh, Triangle, Texture } from 'ogl';

/**
 * DaylightSkyRenderer: Comprehensive Living Weather Atmosphere Engine powered by OGL.
 * 
 * Capabilities:
 * - Approved Phase B.2 Daylight Atmosphere: Rich azure Rayleigh scattering palette,
 *   soft luminous solar core disc with expansive forward-scattering Mie corona and atmospheric halo.
 * - Real Moon: Astronomical phase terminator, maria cratering, earthshine, and horizon altitude suppression.
 * - Living Night Sky: Deep natural midnight-navy/sapphire palette with stable procedural stars.
 * - Multi-layer seamless cloud simulation with parallax and directional day/night rim illumination.
 * - Precipitation & severe weather: fine directional rain streaks, gentle fluttering snow,
 *   soft intra-cloud lightning flashes for thunderstorms, and atmospheric fog/mist.
 * - Smooth parametric interpolation (no jarring state changes or canvas re-creations).
 * - High performance: capped DPR, auto-pause when hidden, zero WebGL resource leaks.
 */

const VERTEX_SHADER = /* glsl */ `
  attribute vec2 position;
  attribute vec2 uv;
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = vec4(position, 0.0, 1.0);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying vec2 vUv;

  uniform vec2 uResolution;
  uniform float uTime;
  uniform float uSolarElevation; // in degrees (-30 to +90)
  uniform vec2 uSunPos;          // normalized screen coordinate [0..1]
  uniform float uIsDay;          // 0.0 (night) to 1.0 (day)
  uniform vec2 uMoonPos;         // normalized screen coordinate [0..1]
  uniform float uMoonVisible;    // 0.0 to 1.0 (elevation > 0 & cloud visibility)
  uniform float uMoonPhase;      // 0.0 to 1.0 (fraction illuminated)
  uniform float uMoonWaxing;     // 1.0 = waxing, 0.0 = waning
  uniform float uCloudCover;     // 0.0 to 1.0
  uniform vec2 uWindDir;         // normalized wind direction vector
  uniform float uWindSpeed;      // km/h
  uniform float uRainIntensity;  // 0.0 to 1.0
  uniform float uSnowIntensity;  // 0.0 to 1.0
  uniform float uLightning;      // 0.0 to 1.0 (soft cloud illumination)
  uniform float uFog;            // 0.0 to 1.0
  uniform float uTemperature;    // ambient temperature in °C
  uniform float uHaloIntensity;  // 0.0 to 1.0 (authentic 22° ice crystal halo)

  uniform sampler2D tCumulus;
  uniform sampler2D tCirrus;
  uniform sampler2D tMoon;

  // Pseudo-random hash for procedural stars and precipitation
  float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  // 1. Approved Phase B.2 Daylight Atmospheric Scattering Palettes
  vec3 getZenithColor(float elev) {
    if (elev > 35.0) {
      // Crisp clear noon azure
      return vec3(0.11, 0.42, 0.78);
    } else if (elev > 15.0) {
      // Midday deep sky blue
      return vec3(0.14, 0.45, 0.84);
    } else if (elev > 2.0) {
      // Golden hour deep indigo-violet
      float t = (elev - 2.0) / 13.0;
      return mix(vec3(0.19, 0.21, 0.50), vec3(0.14, 0.45, 0.84), t);
    } else if (elev > -6.0) {
      // Sunset / Civil Twilight deep cobalt-indigo
      float t = (elev + 6.0) / 8.0;
      return mix(vec3(0.045, 0.068, 0.19), vec3(0.19, 0.21, 0.50), t);
    } else {
      // Nautical twilight / night
      return vec3(0.025, 0.040, 0.115);
    }
  }

  vec3 getMidSkyColor(float elev) {
    if (elev > 35.0) {
      return vec3(0.32, 0.62, 0.92);
    } else if (elev > 15.0) {
      return vec3(0.36, 0.66, 0.95);
    } else if (elev > 2.0) {
      // Golden hour rose-amber midtones
      float t = (elev - 2.0) / 13.0;
      return mix(vec3(0.78, 0.36, 0.44), vec3(0.36, 0.66, 0.95), t);
    } else if (elev > -6.0) {
      // Sunset / Civil Twilight violet-plum
      float t = (elev + 6.0) / 8.0;
      return mix(vec3(0.18, 0.13, 0.34), vec3(0.78, 0.36, 0.44), t);
    } else {
      return vec3(0.045, 0.072, 0.165);
    }
  }

  vec3 getHorizonColor(float elev) {
    if (elev > 35.0) {
      // Luminous cyan-white aerosol haze
      return vec3(0.72, 0.86, 0.98);
    } else if (elev > 15.0) {
      return vec3(0.75, 0.88, 0.99);
    } else if (elev > 2.0) {
      // Golden hour warm amber-gold
      float t = (elev - 2.0) / 13.0;
      return mix(vec3(0.98, 0.62, 0.20), vec3(0.75, 0.88, 0.99), t);
    } else if (elev > -6.0) {
      // Sunset / Civil Twilight coral-amber horizon glow
      float t = (elev + 6.0) / 8.0;
      return mix(vec3(0.46, 0.19, 0.30), vec3(0.98, 0.62, 0.20), t);
    } else {
      return vec3(0.09, 0.13, 0.25);
    }
  }

  // 2. Night Sky Gradient (Deep iOS Midnight-Sapphire with subtle airglow & horizon depth)
  vec3 getNightSky(vec2 uv, float h) {
    vec3 zenithNight = vec3(0.016, 0.032, 0.088);
    vec3 midNight = vec3(0.045, 0.082, 0.195);
    vec3 horizonNight = vec3(0.105, 0.165, 0.315);
    vec3 base = mix(mix(horizonNight, midNight, smoothstep(0.0, 0.48, h)), zenithNight, smoothstep(0.42, 1.0, h));

    // Subtle diagonal Milky Way / atmospheric airglow band (zero extra textures)
    float bandAxis = (uv.x * 0.65 + uv.y * 0.85) - 0.72;
    float band = exp(-bandAxis * bandAxis * 14.0) * smoothstep(0.15, 0.85, h);
    float bandWave = sin(uv.x * 9.0 + uv.y * 5.0) * 0.5 + 0.5;
    base += vec3(0.032, 0.052, 0.115) * band * (0.65 + 0.35 * bandWave);
    return base;
  }

  // Seamless 2D Procedural Cloud Noise & Domain-Warped fBm (Apple iOS Weather style — zero circle stamps or tile seams)
  float cloudHash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  float cloudNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = cloudHash(i);
    float b = cloudHash(i + vec2(1.0, 0.0));
    float c = cloudHash(i + vec2(0.0, 1.0));
    float d = cloudHash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float cloudFbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 5; i++) {
      v += a * cloudNoise(p);
      p = rot * p * 2.03 + vec2(17.1, 31.7);
      a *= 0.5;
    }
    return v;
  }

  float sampleCumulusField(vec2 p, float drift) {
    vec2 q = vec2(
      cloudFbm(p + vec2(0.0, 0.0) + drift * 0.18),
      cloudFbm(p + vec2(5.2, 1.3) - drift * 0.12)
    );
    float base = cloudFbm(p + q * 1.15);
    float detail = cloudFbm(p * 2.35 - q * 0.65 + drift * 0.25);
    return clamp(base * 0.72 + detail * 0.28, 0.0, 1.0);
  }

  // 3. Fine iOS Circular Pinpoint Starfield (slow Earth-rotation drift + rare Shooting Star)
  vec3 getStars(vec2 uv, float aspect) {
    vec3 stars = vec3(0.0);

    // Subtle right-to-left celestial drift simulating Earth's rotation
    vec2 driftUv = uv + vec2(uTime * 0.0000024, -uTime * 0.0000005);

    // Layer 1: Brighter crisp circular anchor stars (no + cross-glints)
    vec2 p1 = driftUv * vec2(aspect * 24.0, 24.0);
    vec2 ip1 = floor(p1);
    vec2 fp1 = fract(p1) - 0.5;
    float h1 = hash21(ip1);
    if (h1 > 0.72) {
      vec2 jitter1 = vec2(hash21(ip1 + 13.7), hash21(ip1 + 41.3)) - 0.5;
      float d1 = length(fp1 - jitter1 * 0.58);
      float twinkle1 = sin(uTime * 0.0018 * (h1 * 2.8 + 0.8) + h1 * 12.56) * 0.22 + 0.78;
      float core1 = smoothstep(0.030, 0.005, d1);
      float glow1 = exp(-d1 * 42.0) * 0.22;
      vec3 tint1 = mix(vec3(0.84, 0.92, 1.0), vec3(1.0, 0.95, 0.86), fract(h1 * 23.1));
      stars += tint1 * (core1 + glow1) * twinkle1 * mix(0.42, 0.88, fract(h1 * 7.3));
    }

    // Layer 2: Medium/faint pinpoint stars (1px-like circular dots)
    vec2 p2 = driftUv * vec2(aspect * 54.0, 54.0) + 17.3;
    vec2 ip2 = floor(p2);
    vec2 fp2 = fract(p2) - 0.5;
    float h2 = hash21(ip2);
    if (h2 > 0.70) {
      vec2 jitter2 = vec2(hash21(ip2 + 5.1), hash21(ip2 + 29.9)) - 0.5;
      float d2 = length(fp2 - jitter2 * 0.62);
      float twinkle2 = sin(uTime * 0.0012 * (h2 * 2.2 + 0.7) + h2 * 9.42) * 0.18 + 0.82;
      float dot2 = smoothstep(0.026, 0.004, d2);
      stars += vec3(0.86, 0.92, 1.0) * dot2 * twinkle2 * mix(0.16, 0.55, fract(h2 * 11.7));
    }

    // Layer 3: Dense deep-sky micro pinpoints
    vec2 p3 = driftUv * vec2(aspect * 84.0, 84.0) + 41.9;
    vec2 ip3 = floor(p3);
    vec2 fp3 = fract(p3) - 0.5;
    float h3 = hash21(ip3 + 12.4);
    if (h3 > 0.74) {
      vec2 j3 = vec2(hash21(ip3 + 7.2), hash21(ip3 + 31.1)) - 0.5;
      float d3 = length(fp3 - j3 * 0.56);
      float dot3 = smoothstep(0.024, 0.004, d3);
      stars += vec3(0.85, 0.91, 1.0) * dot3 * mix(0.12, 0.34, fract(h3 * 5.9));
    }

    // Layer 4: Rare, Graceful Shooting Star (~2.4s glide once every ~55s, never at t=0)
    float sec = uTime * 0.001;
    float cycleIdx = floor(sec / 55.0);
    float cycleT = mod(sec, 55.0);
    if (cycleT >= 26.0 && cycleT < 28.4) {
      float lin = (cycleT - 26.0) / 2.4;
      float prog = 1.0 - pow(1.0 - lin, 2.0);
      float seed = hash21(vec2(cycleIdx, 4.7));
      vec2 mStart = vec2(0.10 + seed * 0.22, 0.86 + fract(seed * 7.3) * 0.07);
      vec2 mDir = normalize(vec2(0.90, -0.34));
      vec2 mHead = mStart + mDir * (prog * 0.96);
      vec2 rel = (uv - mHead) * vec2(aspect, 1.0);
      vec2 dirAsp = normalize(mDir * vec2(aspect, 1.0));
      float along = dot(rel, -dirAsp);
      float perp = length(rel + dirAsp * along);
      float tailLen = 0.24;
      if (along >= 0.0 && along <= tailLen) {
        float fadeEnv = smoothstep(0.0, 0.12, lin) * smoothstep(1.0, 0.82, lin);
        float tailProfile = (1.0 - along / tailLen);
        float width = mix(0.0018, 0.0004, along / tailLen);
        float streak = smoothstep(width * 2.2, 0.0, perp) * pow(tailProfile, 2.1) * fadeEnv;
        float headGlow = smoothstep(0.0045, 0.0, length(rel)) * fadeEnv;
        stars += vec3(0.92, 0.96, 1.0) * (streak * 0.72 + headGlow * 0.95);
      }
    }

    return clamp(stars, vec3(0.0), vec3(1.1));
  }

  // 4. Directional Rain Streaks (3 depth layers, 10-14° slant, motion-blurred streaks)
  float getRain(vec2 uv, float aspect, float time, vec2 windDir, float intensity) {
    if (intensity < 0.02) return 0.0;
    float slant = clamp(0.21 + windDir.x * 0.05, 0.17, 0.26);
    vec2 rUv = vec2(uv.x * aspect + uv.y * slant, uv.y);
    float rain = 0.0;

    // Layer 1: Crisp bright foreground streaks
    vec2 p1 = rUv * vec2(74.0, 5.2) + vec2(0.0, time * 26.0);
    vec2 ip1 = floor(p1);
    vec2 fp1 = fract(p1);
    float h1 = hash21(ip1);
    if (h1 > (1.0 - intensity * 0.30)) {
      float xOff = (hash21(ip1 + 3.1) - 0.5) * 0.45;
      float drop = smoothstep(0.042, 0.0, abs(fp1.x - 0.5 - xOff))
                 * smoothstep(0.02, 0.55, fp1.y) * smoothstep(0.98, 0.65, fp1.y);
      rain += drop * 0.78;
    }

    // Layer 2: Softer mid-ground streaks
    vec2 p2 = rUv * vec2(126.0, 8.0) + vec2(0.0, time * 32.0);
    vec2 ip2 = floor(p2);
    vec2 fp2 = fract(p2);
    float h2 = hash21(ip2 + 54.12);
    if (h2 > (1.0 - intensity * 0.44)) {
      float xOff2 = (hash21(ip2 + 7.4) - 0.5) * 0.42;
      float drop = smoothstep(0.048, 0.0, abs(fp2.x - 0.5 - xOff2))
                 * smoothstep(0.02, 0.60, fp2.y) * smoothstep(0.98, 0.62, fp2.y);
      rain += drop * 0.48;
    }

    // Layer 3: Distant fine misty rain sheets
    vec2 p3 = rUv * vec2(210.0, 12.0) + vec2(0.0, time * 40.0);
    vec2 ip3 = floor(p3);
    vec2 fp3 = fract(p3);
    float h3 = hash21(ip3 + 91.7);
    if (h3 > (1.0 - intensity * 0.56)) {
      float xOff3 = (hash21(ip3 + 11.2) - 0.5) * 0.4;
      float drop = smoothstep(0.055, 0.0, abs(fp3.x - 0.5 - xOff3))
                 * smoothstep(0.0, 0.65, fp3.y) * smoothstep(1.0, 0.6, fp3.y);
      rain += drop * 0.24;
    }

    return clamp(rain, 0.0, 1.0);
  }

  // 5. Multi-Depth Bokeh Snowflakes (3 layers with gentle horizontal sine-wave sway)
  float getSnow(vec2 uv, float aspect, float time, vec2 windDir, float intensity) {
    if (intensity < 0.02) return 0.0;
    float slant = windDir.x * 0.14;
    vec2 sUv = vec2(uv.x * aspect + uv.y * slant, uv.y);
    float snow = 0.0;

    // Layer 1: Large soft out-of-focus foreground bokeh flakes
    vec2 p1 = sUv * vec2(15.0, 15.0);
    p1.y += time * 1.35;
    p1.x += sin(time * 1.4 + p1.y * 0.45) * 0.42;
    vec2 ip1 = floor(p1);
    vec2 fp1 = fract(p1) - 0.5;
    float h1 = hash21(ip1);
    if (h1 > (1.0 - intensity * 0.22)) {
      vec2 j1 = (vec2(hash21(ip1 + 2.3), hash21(ip1 + 8.9)) - 0.5) * 0.36;
      float r1 = mix(0.18, 0.32, fract(h1 * 9.1));
      snow += smoothstep(r1, r1 * 0.20, length(fp1 - j1)) * 0.48;
    }

    // Layer 2: Medium crisp flakes
    vec2 p2 = sUv * vec2(32.0, 32.0) + 11.4;
    p2.y += time * 2.1;
    p2.x += cos(time * 1.9 + p2.y * 0.52) * 0.34;
    vec2 ip2 = floor(p2);
    vec2 fp2 = fract(p2) - 0.5;
    float h2 = hash21(ip2 + 37.2);
    if (h2 > (1.0 - intensity * 0.36)) {
      vec2 j2 = (vec2(hash21(ip2 + 4.1), hash21(ip2 + 7.7)) - 0.5) * 0.42;
      float r2 = mix(0.09, 0.17, fract(h2 * 6.3));
      snow += smoothstep(r2, r2 * 0.12, length(fp2 - j2)) * 0.78;
    }

    // Layer 3: Tiny distant background snow particles
    vec2 p3 = sUv * vec2(68.0, 68.0) + 29.7;
    p3.y += time * 2.9;
    p3.x += sin(time * 2.5 + p3.y * 0.4) * 0.26;
    vec2 ip3 = floor(p3);
    vec2 fp3 = fract(p3) - 0.5;
    float h3 = hash21(ip3 + 78.4);
    if (h3 > (1.0 - intensity * 0.52)) {
      vec2 j3 = (vec2(hash21(ip3 + 1.7), hash21(ip3 + 6.4)) - 0.5) * 0.4;
      float r3 = mix(0.05, 0.11, fract(h3 * 4.3));
      snow += smoothstep(r3, 0.0, length(fp3 - j3)) * 0.52;
    }

    return clamp(snow, 0.0, 1.0);
  }

  void main() {
    vec2 uv = vUv;
    float aspect = uResolution.x / max(1.0, uResolution.y);
    float h = uv.y;

    // 1. Base Sky Gradient (Daylight untouched; smooth Twilight bridge across -9°..+2°)
    float elevSkyMix = smoothstep(-9.0, 2.0, uSolarElevation);
    float effectiveDaySky = max(uIsDay, elevSkyMix);

    vec3 dayZenith = getZenithColor(uSolarElevation);
    vec3 dayMid = getMidSkyColor(uSolarElevation);
    vec3 dayHorizon = getHorizonColor(uSolarElevation);
    vec3 clearDaySky = mix(mix(dayHorizon, dayMid, smoothstep(0.0, 0.45, h)), dayZenith, smoothstep(0.40, 1.0, h));

    vec3 clearNightSky = getNightSky(uv, h);
    vec3 clearSky = mix(clearNightSky, clearDaySky, effectiveDaySky);

    // Subtle lingering warm horizon band during golden hour & civil twilight
    float twilightBand = (1.0 - smoothstep(2.0, 12.0, uSolarElevation)) * smoothstep(-8.5, -1.0, uSolarElevation);
    float horizonGlowMask = exp(-h * 4.2) * twilightBand * (1.0 - smoothstep(0.5, 0.95, uCloudCover));
    clearSky += vec3(0.32, 0.14, 0.16) * horizonGlowMask;

    // Overcast desaturation (only active under dense cloud cover)
    vec3 overcastDay = vec3(0.55, 0.60, 0.66) * (0.65 + 0.35 * h);
    vec3 overcastNight = vec3(0.045, 0.052, 0.070) * (0.70 + 0.30 * h);
    vec3 overcastSky = mix(overcastNight, overcastDay, effectiveDaySky);

    // Rich storm slate-blue for rain (#1a2536 -> #2c3b50)
    if (uRainIntensity > 0.1) {
      vec3 rainDay = mix(vec3(0.173, 0.231, 0.314), vec3(0.102, 0.145, 0.212), h);
      vec3 rainNight = vec3(0.035, 0.048, 0.072);
      overcastSky = mix(overcastSky, mix(rainNight, rainDay, effectiveDaySky), smoothstep(0.1, 0.6, uRainIntensity));
    }

    // Cool winter slate-blue for snow (#475d78 -> #687f9b) so white "25°" stays crisp
    if (uSnowIntensity > 0.1) {
      vec3 snowDay = mix(vec3(0.408, 0.498, 0.608), vec3(0.278, 0.365, 0.471), h);
      vec3 snowNight = vec3(0.075, 0.098, 0.140);
      overcastSky = mix(overcastSky, mix(snowNight, snowDay, effectiveDaySky), smoothstep(0.1, 0.5, uSnowIntensity));
    }

    float overcastMix = smoothstep(0.45, 0.85, uCloudCover);
    vec3 skyColor = mix(clearSky, overcastSky, overcastMix * 0.86);

    // 2. Stars at Night & Deep Twilight (obscured naturally by clouds & daylight)
    vec3 starLight = getStars(uv, aspect);
    float nightStarFactor = 1.0 - smoothstep(-7.0, 1.0, uSolarElevation);
    float starMask = nightStarFactor * (1.0 - smoothstep(0.12, 0.65, uCloudCover)) * smoothstep(0.05, 0.42, h);
    skyColor += starLight * starMask;

    // 3. Apple Weather Corner Sun Wash (Pure Exponential Scattering + Diagonal Lens Flare)
    float mieCorona = 0.0;
    vec3 sunCoronaCol = mix(vec3(1.0, 0.78, 0.52), vec3(1.0, 0.97, 0.92), clamp(uSolarElevation / 25.0, 0.0, 1.0));

    if (uIsDay > 0.02) {
      vec2 dSun = (uv - uSunPos) * vec2(aspect, 1.0);
      float distToSun = length(dSun);

      // Cloud occlusion factor
      float sunOcclusion = (1.0 - smoothstep(0.35, 0.85, uCloudCover)) * uIsDay;
      mieCorona = exp(-distToSun * 4.5) * 0.30;

      // Pure exponential atmospheric scattering (zero hard disc, zero green/cyan rim)
      float glow = pow(max(0.0, 1.0 - distToSun * 0.85), 3.5) * 0.42 + exp(-distToSun * 5.5) * 0.68;
      vec3 sunTargetCol = vec3(1.0, 0.99, 0.96);
      float blendAmt = clamp(glow * sunOcclusion, 0.0, 0.92);
      skyColor = mix(skyColor, sunTargetCol, blendAmt);

      // Authentic 22° Optical Ice Crystal Halo (active when cold/cirrus conditions support it)
      if (uHaloIntensity > 0.01) {
        float haloDist = abs(distToSun - 0.26);
        float halo = smoothstep(0.028, 0.0, haloDist) * 0.18 * uHaloIntensity * sunOcclusion;
        vec3 haloCol = mix(vec3(1.0, 0.92, 0.88), vec3(0.88, 0.94, 1.0), clamp((distToSun - 0.24) / 0.04, 0.0, 1.0));
        skyColor += halo * haloCol;
      }
    }

    // 4. Real Moon (Restored textured 3D lunar sphere, crisp maria & seamless halo)
    if (uIsDay < 0.98 && uMoonVisible > 0.01) {
      vec2 dMoon = (uv - uMoonPos) * vec2(aspect, 1.0);
      float distToMoon = length(dMoon);
      float moonRadius = 0.062;
      float effectivePhase = (uMoonPhase > 0.04 && uMoonPhase < 0.20) ? 0.20 : clamp(uMoonPhase, 0.0, 1.0);

      // Seamless lunar halo outside the disc cutoff
      float lunarCloudClear = 1.0 - smoothstep(0.35, 0.85, uCloudCover);
      float lunarHalo = exp(-distToMoon * 6.5) * 0.24 * (0.35 + 0.65 * effectivePhase) * uMoonVisible * (1.0 - uIsDay);
      float lunarOuter = exp(-distToMoon * 2.5) * 0.09 * (0.35 + 0.65 * effectivePhase) * uMoonVisible * (1.0 - uIsDay);
      skyColor += vec3(0.56, 0.68, 0.92) * (lunarHalo + lunarOuter) * lunarCloudClear;

      if (distToMoon <= moonRadius * 1.04) {
        vec2 mUv = dMoon / moonRadius;
        float rM = length(mUv);

        if (rM <= 1.0) {
          float zN = sqrt(max(0.0, 1.0 - rM * rM));
          vec3 moonNormal = normalize(vec3(mUv.x, mUv.y, zN));

          float lon = atan(moonNormal.x, moonNormal.z) / 6.2831853 + 0.5;
          float lat = asin(clamp(moonNormal.y, -1.0, 1.0)) / 3.14159265 + 0.5;
          vec2 sphereUv = vec2(lon, lat);
          vec4 moonSample = texture2D(tMoon, sphereUv);
          float albedo = moonSample.r;
          float height = moonSample.g;

          // Subtle relief normal perturbation along craters & maria rims
          float hDx = texture2D(tMoon, sphereUv + vec2(0.004, 0.0)).g - height;
          float hDy = texture2D(tMoon, sphereUv + vec2(0.0, 0.004)).g - height;
          vec3 perturbedNormal = normalize(moonNormal + vec3(-hDx, -hDy, 0.0) * 1.6);

          vec3 moonSurface = mix(vec3(0.46, 0.49, 0.55), vec3(0.96, 0.97, 0.99), albedo);

          // 3D astronomical phase direction (waxing lit from right, waning lit from left)
          float phaseAngle = (1.0 - effectivePhase) * 3.14159265;
          float sideSign = (uMoonWaxing > 0.5) ? 1.0 : -1.0;
          vec3 sunDir = normalize(vec3(sideSign * sin(phaseAngle), 0.16, cos(phaseAngle)));

          float ndotl = dot(perturbedNormal, sunDir);
          float litFactor = smoothstep(-0.04, 0.15, ndotl);
          float limbLift = pow(clamp(ndotl * 0.78 + 0.22, 0.0, 1.0), 0.38);
          float litIntensity = litFactor * limbLift;

          float edgeAa = smoothstep(1.0, 0.92, rM);
          float moonCloudOcclusion = 1.0 - smoothstep(0.25, 0.85, uCloudCover);
          float moonAlpha = edgeAa * moonCloudOcclusion * uMoonVisible * (1.0 - uIsDay);

          vec3 skyEarthshine = skyColor * 1.12 + vec3(0.03, 0.05, 0.09);
          vec3 moonCol = mix(skyEarthshine, moonSurface, litIntensity);
          float blendWeight = mix(0.18, 1.0, litIntensity) * moonAlpha;
          skyColor = mix(skyColor, moonCol, blendWeight);
        }
      }
    }

    // 5. High-Altitude Cirrus Cloud Layer (seamless procedural feather wisps; subtle floor on Sunny days)
    float windSpeedFactor = clamp(uWindSpeed / 30.0, 0.2, 1.8);
    float driftTime = uTime * 0.00012 * windSpeedFactor;
    vec2 cirrusUv = vec2(uv.x * aspect, uv.y) * vec2(1.8, 3.2) + uWindDir * (driftTime * 0.55);
    float cirrusRaw = cloudFbm(cirrusUv + vec2(cloudFbm(cirrusUv * 0.7) * 1.2, 0.0));
    float cirrusCover = max(uCloudCover, 0.20 * uIsDay);
    float cirrusMask = smoothstep(0.06, 0.26, cirrusCover);
    float cirrusThreshold = mix(0.76, 0.34, clamp(cirrusCover * 1.1, 0.0, 1.0));
    float cirrusAlpha = smoothstep(cirrusThreshold, cirrusThreshold + 0.32, cirrusRaw) * 0.36 * cirrusMask;
    float coverMask = smoothstep(0.06, 0.26, uCloudCover);
    vec3 cirrusDay = mix(vec3(0.96, 0.97, 1.0), sunCoronaCol, mieCorona * 0.4);
    vec3 cirrusNight = vec3(0.14, 0.18, 0.28);
    vec3 cirrusColor = mix(cirrusNight, cirrusDay, uIsDay);
    skyColor = mix(skyColor, cirrusColor, cirrusAlpha * (1.0 - overcastMix * 0.5));

    // 6. Low-to-Mid Volumetric Cumulus Cloud Layer (seamless domain-warped fBm, zero circles/seams)
    vec2 cloudPos = vec2(uv.x * aspect, uv.y) * vec2(2.15, 2.55) + uWindDir * (driftTime * 1.1);
    float cumulusAlpha = sampleCumulusField(cloudPos, driftTime);

    float coverageThreshold = mix(0.84, 0.26, clamp(uCloudCover, 0.0, 1.0));
    float cloudDensity = smoothstep(coverageThreshold - 0.08, coverageThreshold + 0.26, cumulusAlpha) * coverMask;
    // Soften near bottom edge so cards & hourly forecast remain readable
    cloudDensity *= mix(0.55, 1.0, smoothstep(0.0, 0.45, uv.y));

    // Directional light-scattering & Beer-Lambert self-shadowing (1 offset sample toward light source)
    vec2 lightPos = mix(uMoonPos, uSunPos, uIsDay);
    vec2 toLight = normalize((lightPos - uv) * vec2(aspect, 1.0) + vec2(0.001));
    float lightSample = sampleCumulusField(cloudPos + toLight * 0.14, driftTime);
    // Where density drops toward the sun/moon, clouds get a bright silver lining; thick interiors darken
    float silverLining = clamp((cumulusAlpha - lightSample) * 2.6 + 0.32, 0.0, 1.0) * cloudDensity;
    float selfShadow = exp(-max(0.0, cumulusAlpha - 0.22) * 1.35);

    float sunRim = silverLining * (0.26 + mieCorona * 1.15) * uIsDay;
    float moonRim = silverLining * exp(-length((uv - uMoonPos) * vec2(aspect, 1.0)) * 4.8) * 0.55 * (1.0 - uIsDay) * uMoonVisible;

    float verticalShading = mix(0.68, 1.06, smoothstep(0.10, 0.88, uv.y)) * mix(0.74, 1.08, selfShadow);
    vec3 cloudDayBase = mix(vec3(0.72, 0.77, 0.84), vec3(0.98, 0.99, 1.0), verticalShading);
    cloudDayBase = mix(cloudDayBase, sunCoronaCol * 0.95, clamp((18.0 - uSolarElevation) / 20.0, 0.0, 0.45));

    vec3 cloudNightBase = mix(vec3(0.048, 0.068, 0.12), vec3(0.125, 0.165, 0.25), verticalShading);
    vec3 cloudBaseColor = mix(cloudNightBase, cloudDayBase, uIsDay);

    // Darken storm clouds for rain / thunderstorm
    if (uRainIntensity > 0.5) {
      cloudBaseColor *= mix(0.85, 0.42, (uRainIntensity - 0.5) * 2.0);
    }

    vec3 finalCloudColor = cloudBaseColor + sunCoronaCol * sunRim + vec3(0.72, 0.82, 1.0) * moonRim;
    skyColor = mix(skyColor, finalCloudColor, cloudDensity * 0.92);

    // 6b. iPhone 15 5-Element Optical Lens Flare — ONLY during bright daytime Clear / Sunny
    if (uIsDay > 0.90 && uCloudCover < 0.25 && uRainIntensity < 0.02 && uSunPos.y > 0.22 && uSolarElevation > 15.0) {
      vec2 axisEnd = vec2(0.16, 0.16);
      float flareDrift = sin(uTime * 0.00025) * 0.006;
      float flareOcclusion = (1.0 - smoothstep(0.35, 0.85, uCloudCover)) * uIsDay * (1.0 - cloudDensity * 0.65);

      // Element 1 (t = 0.22): Soft warm-white aperture bokeh disc with thin brighter rim
      vec2 p1 = mix(uSunPos, axisEnd, 0.22 + flareDrift);
      float d1 = length((uv - p1) * vec2(aspect, 1.0));
      float e1Fill = smoothstep(0.034, 0.024, d1) * 0.13;
      float e1Rim = exp(-pow((d1 - 0.031) / 0.003, 2.0)) * 0.16;
      vec3 flare1 = (e1Fill + e1Rim) * vec3(1.0, 0.97, 0.92);

      // Element 2 (t = 0.38): Signature large thin optical ring with chromatic dispersion
      vec2 p2 = mix(uSunPos, axisEnd, 0.38 - flareDrift * 0.7);
      float d2 = length((uv - p2) * vec2(aspect, 1.0));
      float e2Inner = exp(-pow((d2 - (0.155 - 0.004)) / 0.0055, 2.0));
      float e2Outer = exp(-pow((d2 - (0.155 + 0.004)) / 0.0055, 2.0));
      float e2Core = exp(-pow((d2 - 0.155) / 0.005, 2.0));
      vec3 flare2 = (e2Inner * vec3(1.0, 0.86, 0.68) * 0.16)
                  + (e2Core * vec3(1.0, 0.98, 0.96) * 0.12)
                  + (e2Outer * vec3(0.76, 0.90, 1.0) * 0.16);

      // Element 3 (t = 0.54): Medium translucent aperture bokeh circle + crisp edge ring
      vec2 p3 = mix(uSunPos, axisEnd, 0.54 + flareDrift * 0.8);
      float d3 = length((uv - p3) * vec2(aspect, 1.0));
      float e3Fill = smoothstep(0.060, 0.044, d3) * 0.11;
      float e3Rim = exp(-pow((d3 - 0.057) / 0.0025, 2.0)) * 0.14;
      vec3 flare3 = (e3Fill + e3Rim) * vec3(0.94, 0.97, 1.0);

      // Element 4 (t = 0.68): Small pale-aqua/mint lens flare disc
      vec2 p4 = mix(uSunPos, axisEnd, 0.68 - flareDrift * 0.5);
      float d4 = length((uv - p4) * vec2(aspect, 1.0));
      float e4 = smoothstep(0.024, 0.012, d4) * 0.18;
      vec3 flare4 = e4 * vec3(0.74, 0.98, 0.92);

      // Element 5 (t = 0.80): Small warm-gold pinpoint bokeh dot
      vec2 p5 = mix(uSunPos, axisEnd, 0.80 + flareDrift * 0.4);
      float d5 = length((uv - p5) * vec2(aspect, 1.0));
      float e5 = smoothstep(0.013, 0.003, d5) * 0.22;
      vec3 flare5 = e5 * vec3(1.0, 0.88, 0.58);

      vec3 totalFlare = (flare1 + flare2 + flare3 + flare4 + flare5) * flareOcclusion;
      // Screen-like blend so flare reads clearly without blowing out bright white text
      skyColor = 1.0 - (1.0 - skyColor) * (1.0 - clamp(totalFlare, 0.0, 0.35));
    }

    // 7. Thunderstorm Lightning (soft illumination of cloud deck)
    if (uLightning > 0.01) {
      vec3 lightningColor = vec3(0.70, 0.80, 1.0);
      skyColor += lightningColor * uLightning * (0.35 + 0.65 * cumulusAlpha);
    }

    // 8. Precipitation Streaks (Rain / Snow)
    float rain = getRain(uv, aspect, uTime * 0.001, uWindDir, uRainIntensity);
    if (rain > 0.01) {
      vec3 rainColor = mix(vec3(0.40, 0.45, 0.55), vec3(0.85, 0.90, 0.98), uIsDay);
      skyColor = mix(skyColor, rainColor, rain * 0.55);
    }

    float snow = getSnow(uv, aspect, uTime * 0.001, uWindDir, uSnowIntensity);
    if (snow > 0.01) {
      vec3 snowColor = mix(vec3(0.65, 0.70, 0.80), vec3(0.98, 0.99, 1.0), uIsDay);
      skyColor = mix(skyColor, snowColor, snow * 0.82);
    }

    // 9. Fog & Mist Diffusion (only when active fog is present)
    if (uFog > 0.02) {
      vec3 fogColor = mix(vec3(0.08, 0.10, 0.14), vec3(0.64, 0.68, 0.72), uIsDay);
      skyColor = mix(skyColor, fogColor, uFog * 0.72);
    }

    // 10. Subtle Temperature Atmospheric Tinting (preserving foreground readability)
    float tempFactor = clamp((uTemperature - 15.0) / 20.0, -1.0, 1.0);
    vec3 tempTint = mix(
      vec3(0.97, 0.99, 1.03), // Cold: crystalline sapphire tint (+3% blue)
      vec3(1.03, 1.00, 0.97), // Hot: warm solar amber glow (+3% warm)
      tempFactor * 0.5 + 0.5
    );
    skyColor *= tempTint;

    // 11. Subtle Atmospheric Vignette for depth and text legibility
    float vignette = smoothstep(1.3, 0.4, length((uv - 0.5) * vec2(1.0, 0.8)));
    skyColor = mix(skyColor * 0.92, skyColor, vignette);

    gl_FragColor = vec4(skyColor, 1.0);
  }
`;

/**
 * Robust visibility normalizer across provider differences (km vs meters).
 * Returns normalized visibility in meters (standard SI).
 */
export function normalizeVisibilityMeters(vis) {
  if (vis == null || typeof vis !== 'number' || Number.isNaN(vis) || vis <= 0) return 10000;
  // If explicitly passed in kilometers (e.g. <= 50), convert to meters
  if (vis <= 50) return Math.round(vis * 1000);
  return Math.round(vis);
}

export class DaylightSkyRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.disposed = false;
    this.animId = null;

    // Time tracking (randomized initial phase so shooting star doesn't trigger immediately on open)
    this.timeAccumulator = 12000 + Math.random() * 12000;
    this.lastTimestamp = performance.now();

    // Smoothed interpolation states
    this._hasInitialTelemetry = false;
    this.currentElevation = 25.0;
    this.targetElevation = 25.0;
    this.currentIsDay = 1.0;
    this.targetIsDay = 1.0;
    this.currentCoverage = 0.2;
    this.targetCoverage = 0.2;
    this.currentWindSpeed = 10.0;
    this.targetWindSpeed = 10.0;
    this.currentWindDir = [0.85, 0.15];
    this.targetWindDir = [0.85, 0.15];

    // Moon states
    this.currentMoonPhase = 0.98;
    this.targetMoonPhase = 0.98;
    this.currentMoonWaxing = 1.0;
    this.targetMoonWaxing = 1.0;
    this.currentMoonVisible = 1.0;
    this.targetMoonVisible = 1.0;

    // Precipitation & Weather effects
    this.currentRainIntensity = 0.0;
    this.targetRainIntensity = 0.0;
    this.currentSnowIntensity = 0.0;
    this.targetSnowIntensity = 0.0;
    this.currentFog = 0.0;
    this.targetFog = 0.0;

    // Temperature & Atmospheric Halo states
    this.currentTemperature = 20.0;
    this.targetTemperature = 20.0;
    this.currentHaloIntensity = 0.0;
    this.targetHaloIntensity = 0.0;

    // Lightning scheduling for thunderstorms
    this.isThunderstorm = false;
    this.lightningPulse = 0.0;
    this.nextLightningTime = performance.now() + 3000 + Math.random() * 4000;
    this.lightningActiveUntil = 0;

    // OGL Context initialization with verified full-surface bounds (DPR capped at 1.0 for lightweight GPU)
    const initW = canvas.clientWidth || (canvas.parentElement ? canvas.parentElement.clientWidth : 576) || 576;
    const initH = canvas.clientHeight || (canvas.parentElement ? canvas.parentElement.clientHeight : 340) || 340;
    const dpr = 1.0;
    try {
      this.renderer = new Renderer({
        canvas,
        width: initW,
        height: initH,
        dpr,
        alpha: false,
        antialias: false,
        powerPreference: 'low-power',
      });
      this.gl = this.renderer.gl;
    } catch (err) {
      console.warn('[DaylightSkyRenderer] Failed to initialize WebGL context:', err);
      this.renderer = null;
      this.gl = null;
      return;
    }

    this.initScene();
    this.setupContextListeners();
  }

  initScene() {
    if (!this.gl) return;
    const gl = this.gl;

    // Fullscreen single triangle (more efficient than 2 quads, avoids diagonal raster seam)
    this.geometry = new Triangle(gl);

    // Textures: 1x1 placeholder pixels until images load
    this.cumulusTexture = new Texture(gl, {
      wrapS: gl.REPEAT,
      wrapT: gl.REPEAT,
      minFilter: gl.LINEAR,
      magFilter: gl.LINEAR,
    });
    this.cirrusTexture = new Texture(gl, {
      wrapS: gl.REPEAT,
      wrapT: gl.REPEAT,
      minFilter: gl.LINEAR,
      magFilter: gl.LINEAR,
    });

    // Seamlessly resolve textures across both Vite dev server and Electron file:// production protocol
    const baseHref = (typeof window !== 'undefined' && window.location?.href) ? window.location.href : 'http://localhost/';
    const cumulusUrl = new URL('./weather/cloud-cumulus.png', baseHref).href;
    const cirrusUrl = new URL('./weather/cloud-cirrus.png', baseHref).href;

    this.loadTexture(this.cumulusTexture, cumulusUrl);
    this.loadTexture(this.cirrusTexture, cirrusUrl);
    this.moonTexture = this.createLunarTexture(gl);

    // Shader Program with full daylight, nighttime, and precipitation uniforms
    this.program = new Program(gl, {
      vertex: VERTEX_SHADER,
      fragment: FRAGMENT_SHADER,
      uniforms: {
        uResolution: { value: [this.canvas.width || 520, this.canvas.height || 352] },
        uTime: { value: 0 },
        uSolarElevation: { value: 25.0 },
        uSunPos: { value: [0.76, 0.65] },
        uIsDay: { value: 1.0 },
        uMoonPos: { value: [0.80, 0.78] },
        uMoonVisible: { value: 1.0 },
        uMoonPhase: { value: 0.98 },
        uMoonWaxing: { value: 1.0 },
        uCloudCover: { value: 0.2 },
        uWindDir: { value: [0.85, 0.15] },
        uWindSpeed: { value: 10.0 },
        uRainIntensity: { value: 0.0 },
        uSnowIntensity: { value: 0.0 },
        uLightning: { value: 0.0 },
        uFog: { value: 0.0 },
        uTemperature: { value: 20.0 },
        uHaloIntensity: { value: 0.0 },
        tCumulus: { value: this.cumulusTexture },
        tCirrus: { value: this.cirrusTexture },
        tMoon: { value: this.moonTexture },
      },
    });

    this.mesh = new Mesh(gl, { geometry: this.geometry, program: this.program });
  }

  createLunarTexture(gl) {
    const size = 256;
    const data = new Uint8Array(size * size * 4);

    // Deterministic pseudo-random helper
    const hash2 = (x, y) => {
      const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
      return s - Math.floor(s);
    };
    const smoothNoise = (x, y) => {
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      const fx = x - ix;
      const fy = y - iy;
      const ux = fx * fx * (3 - 2 * fx);
      const uy = fy * fy * (3 - 2 * fy);
      const a = hash2(ix, iy);
      const b = hash2(ix + 1, iy);
      const c = hash2(ix, iy + 1);
      const d = hash2(ix + 1, iy + 1);
      return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
    };
    const fbm = (x, y) => {
      let val = 0;
      let amp = 0.5;
      let freq = 1;
      for (let i = 0; i < 5; i += 1) {
        val += amp * smoothNoise(x * freq, y * freq);
        freq *= 2.05;
        amp *= 0.5;
      }
      return val;
    };

    // Pre-generate deterministic lunar craters
    const craters = [];
    for (let i = 0; i < 110; i += 1) {
      craters.push({
        cx: hash2(i + 1.3, 9.7),
        cy: hash2(i + 7.1, 3.3) * 0.72 + 0.14,
        r: 0.012 + Math.pow(hash2(i * 2.1, 5.5), 2.4) * 0.065,
        depth: 0.14 + hash2(i, 11.9) * 0.22,
      });
    }

    for (let y = 0; y < size; y += 1) {
      const v = y / size;
      for (let x = 0; x < size; x += 1) {
        const u = x / size;
        // Large maria basins + fine highland regolith
        const maria = fbm(u * 4.2 + 1.7, v * 3.8 + 0.4);
        const detail = fbm(u * 18.0 + 4.2, v * 16.0 + 2.1);
        let albedo = 0.34 + maria * 0.44 + detail * 0.24;
        if (maria < 0.46) {
          albedo -= (0.46 - maria) * 0.72; // Dark basaltic maria plains
        }
        let height = 0.5 + (detail - 0.5) * 0.35 + (maria - 0.5) * 0.25;

        // Apply impact craters with bright rims and shadowed bowls
        for (let i = 0; i < craters.length; i += 1) {
          const c = craters[i];
          let dx = Math.abs(u - c.cx);
          if (dx > 0.5) dx = 1.0 - dx;
          const dy = v - c.cy;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d < c.r * 1.45) {
            const rn = d / c.r;
            if (rn < 0.85) {
              const bowl = 1.0 - (rn / 0.85) * (rn / 0.85);
              height -= bowl * c.depth;
              albedo -= bowl * 0.08;
            } else {
              const rim = Math.sin(((rn - 0.85) / 0.60) * Math.PI);
              height += rim * c.depth * 0.45;
              albedo += rim * 0.14;
            }
          }
        }

        const idx = (y * size + x) * 4;
        const aByte = Math.max(20, Math.min(255, Math.round(albedo * 255)));
        const hByte = Math.max(0, Math.min(255, Math.round(height * 255)));
        data[idx] = aByte;
        data[idx + 1] = hByte;
        data[idx + 2] = aByte;
        data[idx + 3] = 255;
      }
    }

    return new Texture(gl, {
      image: data,
      width: size,
      height: size,
      wrapS: gl.REPEAT,
      wrapT: gl.CLAMP_TO_EDGE,
      minFilter: gl.LINEAR,
      magFilter: gl.LINEAR,
      generateMipmaps: false,
    });
  }

  loadTexture(targetTexture, url) {
    if (typeof Image === 'undefined') return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (this.disposed || !this.gl) return;
      targetTexture.image = img;
    };
    img.onerror = (e) => {
      console.warn(`[DaylightSkyRenderer] Failed to load cloud texture ${url}:`, e);
    };
    img.src = url;
  }

  setupContextListeners() {
    this.onContextLost = (e) => {
      e.preventDefault();
      console.warn('[DaylightSkyRenderer] WebGL Context Lost');
      if (this.animId) cancelAnimationFrame(this.animId);
      this.animId = null;
    };

    this.onContextRestored = () => {
      console.info('[DaylightSkyRenderer] WebGL Context Restored. Reinitializing scene.');
      this.initScene();
      this.start();
    };

    this.canvas.addEventListener('webglcontextlost', this.onContextLost, false);
    this.canvas.addEventListener('webglcontextrestored', this.onContextRestored, false);
  }

  setTelemetry({
    isDay = true,
    solarElevation = 25,
    cloudCover = null,
    windSpeed = 10,
    windDirectionDeg = null,
    weatherCode = 0,
    lunar = null,
    precip = 0,
    visibility = null,
    temperature = 20,
    forceHalo = false,
  }) {
    this.targetIsDay = isDay ? 1.0 : 0.0;

    if (typeof solarElevation === 'number') {
      this.targetElevation = solarElevation;
    } else {
      this.targetElevation = isDay ? 30.0 : -30.0;
    }

    if (typeof cloudCover === 'number') {
      this.targetCoverage = Math.max(0.0, Math.min(1.0, cloudCover / 100.0));
    } else if (typeof weatherCode === 'number') {
      if (weatherCode === 0) this.targetCoverage = 0.04;
      else if (weatherCode === 1) this.targetCoverage = 0.20;
      else if (weatherCode === 2) this.targetCoverage = 0.48;
      else if (weatherCode === 3) this.targetCoverage = 0.88;
      else if (weatherCode >= 51) this.targetCoverage = 0.94;
    }

    if (typeof windSpeed === 'number') {
      this.targetWindSpeed = Math.max(2.0, windSpeed);
    }
    if (typeof windDirectionDeg === 'number') {
      const rad = (windDirectionDeg * Math.PI) / 180;
      this.targetWindDir = [Math.cos(rad), Math.sin(rad)];
    }

    // Moon Astronomical Properties
    if (lunar) {
      if (typeof lunar.fractionIlluminated === 'number') {
        this.targetMoonPhase = Math.max(0.0, Math.min(1.0, lunar.fractionIlluminated));
      }
      if (lunar.waxing !== undefined) {
        this.targetMoonWaxing = lunar.waxing ? 1.0 : 0.0;
      }
      if (typeof lunar.altitude === 'number') {
        this.targetMoonVisible = lunar.altitude > 0 ? 1.0 : 0.0;
      } else {
        this.targetMoonVisible = !isDay ? 1.0 : 0.0;
      }
    } else {
      this.targetMoonVisible = !isDay ? 1.0 : 0.0;
    }

    // Severe Weather / Precipitation
    const code = Number(weatherCode) || 0;

    // Rain: WMO 51-67, 80-82, 95-99
    const isRain = (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || (code >= 95);
    if (isRain) {
      const p = typeof precip === 'number' && precip > 0 ? precip : 60;
      this.targetRainIntensity = Math.min(1.0, Math.max(0.35, p / 100.0));
    } else {
      this.targetRainIntensity = 0.0;
    }

    // Snow: WMO 71-77, 85-86
    const isSnow = (code >= 71 && code <= 77) || (code >= 85 && code <= 86);
    if (isSnow) {
      const p = typeof precip === 'number' && precip > 0 ? precip : 60;
      this.targetSnowIntensity = Math.min(1.0, Math.max(0.40, p / 100.0));
    } else {
      this.targetSnowIntensity = 0.0;
    }

    // Thunderstorm: WMO 95-99
    this.isThunderstorm = code >= 95;

    // Visibility Normalization (standard SI meters)
    const visMeters = normalizeVisibilityMeters(visibility);
    const isFog = code === 45 || code === 48 || visMeters < 2000;
    this.targetFog = isFog ? 0.75 : 0.0;

    // Temperature (for subtle color grading)
    if (typeof temperature === 'number' && !Number.isNaN(temperature)) {
      this.targetTemperature = temperature;
    }

    // Snap immediately on first telemetry so opening Weather never flashes Sun -> Moon
    if (!this._hasInitialTelemetry) {
      this._hasInitialTelemetry = true;
      this.currentElevation = this.targetElevation;
      this.currentIsDay = this.targetIsDay;
      this.currentCoverage = this.targetCoverage;
      this.currentWindSpeed = this.targetWindSpeed;
      this.currentWindDir = [...this.targetWindDir];
      this.currentMoonPhase = this.targetMoonPhase;
      this.currentMoonWaxing = this.targetMoonWaxing;
      this.currentMoonVisible = this.targetMoonVisible;
      this.currentRainIntensity = this.targetRainIntensity;
      this.currentSnowIntensity = this.targetSnowIntensity;
      this.currentFog = this.targetFog;
      this.currentTemperature = this.targetTemperature;
    }

    // Condition-gated Optical Ice Halo (22° parhelic halo)
    // Authentically supported when high-altitude hexagonal ice crystals are present in cold air (<= 14°C)
    // with clear/partly cloudy skies (cloud cover 4% to 45%), high solar elevation (> 15°), and good visibility (>= 8000m).
    let supportsIceHalo = Boolean(forceHalo);
    if (!supportsIceHalo && isDay && this.targetElevation > 15.0 && visMeters >= 8000) {
      if (this.targetCoverage >= 0.04 && this.targetCoverage <= 0.45 && this.targetTemperature <= 14.0) {
        supportsIceHalo = true;
      }
    }
    this.targetHaloIntensity = supportsIceHalo ? 1.0 : 0.0;
  }

  resize(width, height) {
    if (!this.renderer || !this.gl || width <= 0 || height <= 0) return;
    this.renderer.setSize(width, height);
    if (this.program?.uniforms?.uResolution) {
      this.program.uniforms.uResolution.value = [this.gl.drawingBufferWidth, this.gl.drawingBufferHeight];
    }
  }

  start() {
    if (this.animId || this.disposed || !this.renderer) return;

    this.lastRenderAt = 0;
    const targetFrameMs = 33.3; // ~30 FPS cap keeps ambient weather silky & lightweight

    const render = (now) => {
      if (this.disposed) return;

      const elapsedSinceRender = now - this.lastRenderAt;
      if (elapsedSinceRender < targetFrameMs) {
        this.animId = requestAnimationFrame(render);
        return;
      }
      this.lastRenderAt = now;

      const deltaMs = Math.min(now - this.lastTimestamp, 64);
      this.lastTimestamp = now;

      const reducedMotion = typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

      // Accumulate time seamlessly (reduced motion slows down clouds)
      const motionScale = reducedMotion ? 0.08 : 1.0;
      this.timeAccumulator += deltaMs * motionScale;

      // Smooth parametric lerp to avoid abrupt jumps across conditions
      this.currentElevation += (this.targetElevation - this.currentElevation) * 0.04;
      this.currentIsDay += (this.targetIsDay - this.currentIsDay) * 0.04;
      this.currentCoverage += (this.targetCoverage - this.currentCoverage) * 0.04;
      this.currentWindSpeed += (this.targetWindSpeed - this.currentWindSpeed) * 0.04;
      this.currentWindDir[0] += (this.targetWindDir[0] - this.currentWindDir[0]) * 0.04;
      this.currentWindDir[1] += (this.targetWindDir[1] - this.currentWindDir[1]) * 0.04;

      this.currentMoonPhase += (this.targetMoonPhase - this.currentMoonPhase) * 0.04;
      this.currentMoonWaxing += (this.targetMoonWaxing - this.currentMoonWaxing) * 0.04;
      this.currentMoonVisible += (this.targetMoonVisible - this.currentMoonVisible) * 0.04;

      this.currentRainIntensity += (this.targetRainIntensity - this.currentRainIntensity) * 0.05;
      this.currentSnowIntensity += (this.targetSnowIntensity - this.currentSnowIntensity) * 0.05;
      this.currentFog += (this.targetFog - this.currentFog) * 0.05;
      this.currentTemperature += (this.targetTemperature - this.currentTemperature) * 0.05;
      this.currentHaloIntensity += (this.targetHaloIntensity - this.currentHaloIntensity) * 0.05;

      // Restrained Thunderstorm Lightning Simulation
      let lightningIntensity = 0.0;
      if (this.isThunderstorm && !reducedMotion) {
        if (now > this.nextLightningTime) {
          this.lightningActiveUntil = now + 160;
          this.nextLightningTime = now + 4000 + Math.random() * 5000;
        }

        if (now < this.lightningActiveUntil) {
          const remaining = this.lightningActiveUntil - now;
          const pulse = Math.sin((remaining / 160) * Math.PI * 2.5);
          lightningIntensity = Math.max(0.0, pulse) * 0.65;
        }
      }

      // Tuck Sun Core at the top-right corner with subtle vertical elevation shift
      const normElev = Math.max(0.0, Math.min(1.0, (this.currentElevation + 5.0) / 75.0));
      const sunY = 0.85 + normElev * 0.06;
      const sunX = 0.94;

      // Calculate Moon Screen Position cleanly in upper-right sky
      const moonY = 0.84;
      const moonX = 0.84;

      if (this.program?.uniforms) {
        const u = this.program.uniforms;
        u.uTime.value = this.timeAccumulator;
        u.uSolarElevation.value = this.currentElevation;
        u.uSunPos.value = [sunX, sunY];
        u.uIsDay.value = this.currentIsDay;
        u.uMoonPos.value = [moonX, moonY];
        u.uMoonVisible.value = this.currentMoonVisible;
        u.uMoonPhase.value = this.currentMoonPhase;
        u.uMoonWaxing.value = this.currentMoonWaxing;
        u.uCloudCover.value = this.currentCoverage;
        u.uWindDir.value = this.currentWindDir;
        u.uWindSpeed.value = this.currentWindSpeed;
        u.uRainIntensity.value = this.currentRainIntensity;
        u.uSnowIntensity.value = this.currentSnowIntensity;
        u.uLightning.value = lightningIntensity;
        u.uFog.value = this.currentFog;
        u.uTemperature.value = this.currentTemperature;
        u.uHaloIntensity.value = this.currentHaloIntensity;
      }

      this.renderer.render({ scene: this.mesh });
      this.animId = requestAnimationFrame(render);
    };

    this.animId = requestAnimationFrame(render);
  }

  stop() {
    if (this.animId) {
      cancelAnimationFrame(this.animId);
      this.animId = null;
    }
  }

  destroy() {
    this.disposed = true;
    this.stop();

    if (this.canvas) {
      this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
      this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    }

    if (this.gl) {
      const ext = this.gl.getExtension('WEBGL_lose_context');
      if (ext) ext.loseContext();
      this.gl = null;
    }
    this.renderer = null;
  }
}
