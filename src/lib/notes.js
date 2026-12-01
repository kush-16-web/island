const STORAGE_KEY = 'island_quick_notes_v1';

const DEFAULT_STATE = {
  scratchpad: '',
  snippets: [],
};

export function loadNotesState() {
  if (typeof window === 'undefined') return { ...DEFAULT_STATE };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATE };
    const parsed = JSON.parse(raw);
    return {
      scratchpad: typeof parsed?.scratchpad === 'string' ? parsed.scratchpad : '',
      snippets: Array.isArray(parsed?.snippets) ? parsed.snippets : [],
    };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

export function saveNotesState(next) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      scratchpad: String(next?.scratchpad || ''),
      snippets: Array.isArray(next?.snippets) ? next.snippets.slice(0, 40) : [],
    }));
  } catch {}
}

export function createSnippet(text) {
  const clean = String(text || '').trim();
  if (!clean) return null;
  return {
    id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    text: clean,
    isLink: /^https?:\/\/[^\s]+$/i.test(clean),
    createdAt: Date.now(),
  };
}
