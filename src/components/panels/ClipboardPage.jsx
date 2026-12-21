import React, { useMemo, useState } from 'react';
import { copyTextReliable } from '../../lib/ai-chat-client';

function clipPreview(item) {
  if (!item) return '';
  if (item.text) return String(item.text).trim();
  if (item.url) return String(item.url).trim();
  if (item.title) return String(item.title).trim();
  if (item.fileName) return String(item.fileName).trim();
  if (item.filePath) {
    const parts = String(item.filePath).split(/[\\/]/);
    return parts[parts.length - 1] || item.filePath;
  }
  return '';
}

export default function ClipboardPage({ items = [] }) {
  const [query, setQuery] = useState('');
  const [copiedId, setCopiedId] = useState(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = items.filter((it) => clipPreview(it).length > 0);
    if (!q) return list;
    return list.filter((it) => clipPreview(it).toLowerCase().includes(q));
  }, [items, query]);

  const handleCopy = async (item) => {
    const text = clipPreview(item);
    let ok = false;
    if (item.id && window.island?.shelf?.copy) {
      try {
        const res = await window.island.shelf.copy(item.id);
        ok = Boolean(res?.ok ?? res);
      } catch {}
    }
    if (!ok && text) {
      ok = await copyTextReliable(text);
    }
    if (ok) {
      setCopiedId(item.id || text);
      setTimeout(() => setCopiedId(null), 1300);
    }
  };

  const handlePasteCurrent = async () => {
    try {
      await window.island?.shelf?.pasteClipboard?.();
    } catch {}
  };

  const handleClear = async () => {
    try {
      await window.island?.shelf?.clear?.('all');
    } catch {}
  };

  return (
    <div className="np-clip-page">
      <div className="np-clip-head">
        <div className="np-clip-search-wrap">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" className="np-clip-search-ico">
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <input
            type="text"
            className="np-clip-search"
            placeholder="Search clipboard…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button type="button" className="np-clip-clear-q" onClick={() => setQuery('')} aria-label="Clear search">
              ×
            </button>
          )}
        </div>
        <button type="button" className="np-clip-head-btn" onClick={handlePasteCurrent} title="Capture current clipboard">
          + Paste
        </button>
        {items.length > 0 && (
          <button type="button" className="np-clip-head-btn np-clip-head-btn--dim" onClick={handleClear} title="Clear history">
            Clear
          </button>
        )}
      </div>

      <div className="np-clip-list">
        {filtered.length === 0 ? (
          <div className="np-clip-empty">
            {query ? 'No matching clipboard items' : 'Clipboard history is empty — copy text or click + Paste'}
          </div>
        ) : (
          filtered.slice(0, 30).map((item) => {
            const text = clipPreview(item);
            const isCopied = copiedId === (item.id || text);
            const isLink = /^https?:\/\//i.test(text) || item.category === 'links';
            const isFile = Boolean(item.filePath);
            return (
              <div key={item.id || text} className="np-clip-row">
                <button
                  type="button"
                  className="np-clip-row-main"
                  onClick={() => handleCopy(item)}
                  title="Click to copy"
                >
                  <span className="np-clip-badge">
                    {isFile ? 'FILE' : isLink ? 'URL' : 'TXT'}
                  </span>
                  <span className="np-clip-text">{text}</span>
                </button>
                <div className="np-clip-acts">
                  <button
                    type="button"
                    className={`np-clip-act-btn${isCopied ? ' is-copied' : ''}`}
                    onClick={() => handleCopy(item)}
                    title={isCopied ? 'Copied' : 'Copy'}
                    aria-label="Copy"
                  >
                    {isCopied ? (
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    ) : (
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="9" y="9" width="13" height="13" rx="2" />
                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                      </svg>
                    )}
                  </button>
                  {item.id && (
                    <button
                      type="button"
                      className="np-clip-act-btn"
                      onClick={() => window.island?.shelf?.remove?.(item.id)}
                      title="Remove"
                      aria-label="Remove"
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
