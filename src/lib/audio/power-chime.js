let powerCtx = null;

function getPowerAudioCtx() {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!powerCtx) powerCtx = new Ctx();
  if (powerCtx.state === 'suspended') {
    powerCtx.resume().catch(() => {});
  }
  return powerCtx;
}

function playSineNote(ctx, freq, startOffset, peakGain = 0.14) {
  const t0 = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, t0);

  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.linearRampToValueAtTime(peakGain, t0 + 0.012); // 12ms attack
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.462); // 450ms decay

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + 0.48);
}

export function playDefaultPowerChime(kind) {
  const ctx = getPowerAudioCtx();
  if (!ctx) return;
  if (kind === 'low-battery') {
    // Soft falling two-note tone (659.25 Hz -> 523.25 Hz)
    playSineNote(ctx, 659.25, 0, 0.12);
    playSineNote(ctx, 523.25, 0.18, 0.12);
  } else {
    // Warm rising fifth (698.46 Hz -> 1046.50 Hz)
    playSineNote(ctx, 698.46, 0, 0.13);
    playSineNote(ctx, 1046.50, 0.14, 0.13);
  }
}

export async function playPowerSound(kind, customUrl = '', muted = false) {
  if (muted) return;
  if (customUrl) {
    try {
      const audio = new Audio(customUrl);
      await audio.play();
      return;
    } catch {}
  }
  playDefaultPowerChime(kind);
}
