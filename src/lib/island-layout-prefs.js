const PAGES_KEY = 'island:notch-pages-order-v1';
const STACK_KEY = 'island:home-stack-order-v1';

export const DEFAULT_NOTCH_PAGES = [
  { id: 'home', label: 'Home', visible: true, locked: true },
  { id: 'shelf', label: 'Shelf', visible: true },
  { id: 'clipboard', label: 'Clipboard', visible: true },
  { id: 'tasks', label: 'Tasks', visible: true },
  { id: 'translate', label: 'Translate', visible: true },
  { id: 'converter', label: 'Converter', visible: true },
  { id: 'speedtest', label: 'Speed Test', visible: true },
];

export const DEFAULT_SMART_STACK = [
  { id: 'weather', label: 'Weather', visible: true },
  { id: 'calendar', label: 'Calendar & Timers', visible: true },
  { id: 'tasks', label: 'Tasks', visible: true },
  { id: 'clipboard', label: 'Clipboard', visible: true },
];

function mergeWithDefaults(saved, defaults) {
  if (!Array.isArray(saved) || saved.length === 0) return defaults.map((d) => ({ ...d }));
  const map = new Map(defaults.map((d) => [d.id, d]));
  const result = [];
  const seen = new Set();
  for (const item of saved) {
    const def = map.get(item?.id);
    if (!def || seen.has(def.id)) continue;
    seen.add(def.id);
    result.push({
      ...def,
      visible: def.locked ? true : item.visible !== false,
    });
  }
  for (const def of defaults) {
    if (!seen.has(def.id)) result.push({ ...def });
  }
  if (!result.some((r) => r.visible)) result[0].visible = true;
  return result;
}

export function loadNotchPagesPrefs() {
  try {
    const raw = localStorage.getItem(PAGES_KEY);
    return mergeWithDefaults(raw ? JSON.parse(raw) : null, DEFAULT_NOTCH_PAGES);
  } catch {
    return DEFAULT_NOTCH_PAGES.map((d) => ({ ...d }));
  }
}

export function saveNotchPagesPrefs(pages) {
  try {
    localStorage.setItem(PAGES_KEY, JSON.stringify(pages));
    window.dispatchEvent(new CustomEvent('island:layout-prefs-changed'));
  } catch {}
}

export function loadSmartStackPrefs() {
  try {
    const raw = localStorage.getItem(STACK_KEY);
    return mergeWithDefaults(raw ? JSON.parse(raw) : null, DEFAULT_SMART_STACK);
  } catch {
    return DEFAULT_SMART_STACK.map((d) => ({ ...d }));
  }
}

export function saveSmartStackPrefs(stack) {
  try {
    localStorage.setItem(STACK_KEY, JSON.stringify(stack));
    window.dispatchEvent(new CustomEvent('island:layout-prefs-changed'));
  } catch {}
}
