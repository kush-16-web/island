// A soft three-note chime that repeats until stopped. Pure Web Audio, no asset files.
let ctx = null;
let timer = null;
let plays = 0;

function audio() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

function tone(freq, start, duration, peak = 0.11, type = 'sine') {
  const c = audio();
  const t0 = c.currentTime + start;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(gain).connect(c.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.05);
}

function phrase(soundName = 'Soft chime') {
  if (soundName === 'Digital clock') {
    tone(880, 0, 0.11, 0.07, 'square');
    tone(880, 0.16, 0.11, 0.07, 'square');
    tone(880, 0.42, 0.11, 0.07, 'square');
    tone(880, 0.58, 0.11, 0.07, 'square');
  } else if (soundName === 'Gentle bell') {
    tone(659.25, 0, 0.85, 0.12, 'sine');
    tone(1318.5, 0, 0.65, 0.05, 'triangle');
    tone(659.25, 0.9, 0.85, 0.1, 'sine');
  } else if (soundName === 'Classic alarm') {
    [0, 0.14, 0.28, 0.42].forEach((t) => tone(1046.5, t, 0.09, 0.06, 'sawtooth'));
  } else {
    // Soft chime
    [880, 1174.66, 1318.51].forEach((freq, i) => tone(freq, i * 0.16, 0.75, 0.11, 'sine'));
  }
}

export function startChime(soundName = 'Soft chime') {
  stopChime();
  plays = 0;
  try {
    phrase(soundName);
    timer = setInterval(() => {
      plays += 1;
      if (plays >= 40) stopChime();
      else phrase(soundName);
    }, 2200);
    return { ok: true };
  } catch (err) {
    // Audio can fail on machines with no output device or suspended context; return failure
    console.warn('[Chime] Audio chime failed to start:', err);
    return { ok: false, error: err?.message || 'Audio output device unavailable' };
  }
}

export function stopChime() {
  clearInterval(timer);
  timer = null;
}
