import { useEffect, useState } from 'react';

function classifyOutputDevice(label = '') {
  const s = String(label || '').toLowerCase();
  if (!s) return 'airplay';
  if (/\b(airpods|earbuds|buds|pods|tws|freebuds|galaxy buds|pixel buds)\b/.test(s)) {
    return 'earbuds';
  }
  if (/\b(headphone|headphones|headset|earphone|earphones|beats|wh-\d+|wf-\d+|qc\d+|bose|sennheiser|sony|jbl|hyperx|razer|steelseries|corsair|logitech g)\b/.test(s)
      || (/\bbluetooth\b/.test(s) && !/\bspeaker\b/.test(s))) {
    return 'headphones';
  }
  return 'airplay';
}

// Module-level cache + warm-up so newly mounted views never flash the AirPlay icon first
let cachedAudioOutput = { kind: 'airplay', label: '' };
const audioSubscribers = new Set();
let warmUpStarted = false;

async function refreshSharedAudioOutput() {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    if (!Array.isArray(devices)) return;
    const outputs = devices.filter((d) => d.kind === 'audiooutput');
    if (outputs.length === 0) return;
    const def = outputs.find((d) => d.deviceId === 'default') || outputs[0];
    const matched = (def.groupId && outputs.find((d) => d.deviceId !== 'default' && d.groupId === def.groupId && d.label)) || def;
    const rawLabel = matched?.label || def?.label || '';
    const cleanLabel = rawLabel.replace(/^Default\s*-\s*/i, '').trim();
    const next = {
      kind: classifyOutputDevice(cleanLabel),
      label: cleanLabel,
    };
    if (next.kind !== cachedAudioOutput.kind || next.label !== cachedAudioOutput.label) {
      cachedAudioOutput = next;
      audioSubscribers.forEach((cb) => cb(next));
    }
  } catch {}
}

function ensureWarmAudioMonitor() {
  if (warmUpStarted || typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
  warmUpStarted = true;
  refreshSharedAudioOutput();
  setTimeout(refreshSharedAudioOutput, 450);
  setTimeout(refreshSharedAudioOutput, 1400);
  navigator.mediaDevices.addEventListener?.('devicechange', refreshSharedAudioOutput);
}

if (typeof window !== 'undefined') {
  ensureWarmAudioMonitor();
}

export function useAudioOutputDevice() {
  const [info, setInfo] = useState(() => cachedAudioOutput);

  useEffect(() => {
    ensureWarmAudioMonitor();
    audioSubscribers.add(setInfo);
    setInfo(cachedAudioOutput);
    refreshSharedAudioOutput();
    return () => {
      audioSubscribers.delete(setInfo);
    };
  }, []);

  return info;
}

export default function AudioOutputIcon({ kind = 'airplay', size = 18 }) {
  if (kind === 'headphones') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.95" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 14v-2a9 9 0 0 1 18 0v2" />
        <rect x="3" y="13.5" width="4" height="6.5" rx="1.8" fill="currentColor" stroke="none" />
        <rect x="17" y="13.5" width="4" height="6.5" rx="1.8" fill="currentColor" stroke="none" />
      </svg>
    );
  }

  if (kind === 'earbuds') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M7.2 5.2a3.3 3.3 0 0 0-3.2 3.4c0 1.6.95 2.9 2.3 3.3v5.4a1.2 1.2 0 0 0 2.4 0v-6.7c.9-.55 1.5-1.45 1.5-2.55a2.85 2.85 0 0 0-3-2.85z" />
        <path d="M16.8 5.2a3.3 3.3 0 0 1 3.2 3.4c0 1.6-.95 2.9-2.3 3.3v5.4a1.2 1.2 0 0 1-2.4 0v-6.7c-.9-.55-1.5-1.45-1.5-2.55a2.85 2.85 0 0 1 3-2.85z" />
      </svg>
    );
  }

  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6.34 15.66a8 8 0 1 1 11.32 0" />
      <path d="M9.17 12.83a4 4 0 1 1 5.66 0" />
      <circle cx="12" cy="10" r="1.1" fill="currentColor" stroke="none" />
      <path d="M12 14.5l4.2 5.5H7.8L12 14.5z" fill="currentColor" stroke="none" />
    </svg>
  );
}
