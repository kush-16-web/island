import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';

const SPRING_TRANSITION = { type: 'spring', stiffness: 520, damping: 34 };

/**
 * True iOS Self-Expanding Pill Menu (UIMenu style):
 * The trigger pill and expanded menu card share the same `layoutId`, so the pill
 * smoothly morphs in-place into a rounded frosted charcoal glass menu card.
 */
export function IosMenu({
  open,
  onOpenChange,
  value,
  options,
  onSelect,
  align = 'top-left',
  layoutId = 'ios-menu-pill',
  triggerClassName = '',
  menuClassName = '',
  maxHeight = 168,
  width = 152,
  ariaLabel,
  triggerLabel,
}) {
  const rootRef = useRef(null);
  const listRef = useRef(null);
  const [hoveredVal, setHoveredVal] = useState(null);
  const [fadeState, setFadeState] = useState({ top: false, bottom: false });

  const updateFade = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const top = el.scrollTop > 2;
    const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 2;
    setFadeState((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
  }, []);

  useEffect(() => {
    if (!open) {
      setHoveredVal(null);
      setFadeState({ top: false, bottom: false });
      return;
    }
    const handlePointerDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) {
        onOpenChange?.(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onOpenChange?.(false);
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    const raf = requestAnimationFrame(updateFade);
    const timer = setTimeout(updateFade, 80);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onOpenChange, updateFade]);

  const maskImage = useMemo(() => {
    if (fadeState.top && fadeState.bottom) {
      return 'linear-gradient(to bottom, transparent 0%, black 12px, black calc(100% - 16px), transparent 100%)';
    }
    if (fadeState.bottom) {
      return 'linear-gradient(to bottom, black 0%, black calc(100% - 16px), transparent 100%)';
    }
    if (fadeState.top) {
      return 'linear-gradient(to bottom, transparent 0%, black 12px, black 100%)';
    }
    return undefined;
  }, [fadeState]);

  const activeOption = options.find((o) => o.value === value);
  const isUp = align.startsWith('bottom');
  const isRight = align.endsWith('right');
  const highlightedVal = hoveredVal ?? value;
  const shellId = `ios-menu-shell-${layoutId}`;

  return (
    <div ref={rootRef} className="ios-menu-root">
      {!open ? (
        <motion.button
          type="button"
          layoutId={shellId}
          layout
          whileTap={{ scale: 0.95 }}
          transition={SPRING_TRANSITION}
          style={{ borderRadius: 999 }}
          className={`ios-menu-trigger${triggerClassName ? ` ${triggerClassName}` : ''}`}
          onClick={() => onOpenChange?.(true)}
          aria-label={ariaLabel}
          aria-expanded={false}
        >
          <motion.span layout="position" className="ios-menu-trigger-label">
            {triggerLabel ?? activeOption?.label ?? value}
          </motion.span>
          <motion.svg
            layout="position"
            width="10"
            height="6"
            viewBox="0 0 10 6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="ios-menu-chev"
          >
            <path d="m1 1 4 4 4-4" />
          </motion.svg>
        </motion.button>
      ) : (
        <>
          {/* Keep layout flow stable while the morphed card expands in-place */}
          <span
            aria-hidden="true"
            className={`ios-menu-trigger ios-menu-spacer${triggerClassName ? ` ${triggerClassName}` : ''}`}
          >
            <span className="ios-menu-trigger-label">{triggerLabel ?? activeOption?.label ?? value}</span>
            <svg width="10" height="6" viewBox="0 0 10 6" fill="none" className="ios-menu-chev">
              <path d="m1 1 4 4 4-4" />
            </svg>
          </span>

          <motion.div
            layoutId={shellId}
            layout
            transition={SPRING_TRANSITION}
            style={{
              borderRadius: 18,
              width: typeof width === 'number' ? `${width}px` : width,
              maxHeight: `${maxHeight}px`,
            }}
            className={`ios-menu-popover is-self-morph${isUp ? ' is-up-inplace' : ' is-down-inplace'}${isRight ? ' is-right' : ' is-left'}${menuClassName ? ` ${menuClassName}` : ''}`}
            onMouseLeave={() => setHoveredVal(null)}
          >
            <motion.div
              ref={listRef}
              className="ios-menu-list"
              style={{
                maxHeight: `${Math.max(60, maxHeight - 10)}px`,
                maskImage,
                WebkitMaskImage: maskImage,
              }}
              onScroll={updateFade}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.14 }}
            >
              {options.map((opt) => {
                const isSelected = opt.value === value;
                const isHighlighted = opt.value === highlightedVal;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    className={`ios-menu-item${isSelected ? ' is-selected' : ''}`}
                    onMouseEnter={() => setHoveredVal(opt.value)}
                    onClick={() => {
                      onSelect?.(opt.value);
                      onOpenChange?.(false);
                    }}
                  >
                    {isHighlighted && (
                      <motion.span
                        layoutId={`${layoutId}-highlight`}
                        className="ios-menu-highlight"
                        transition={{ type: 'spring', stiffness: 500, damping: 35 }}
                      />
                    )}
                    <span className="ios-menu-item-label">{opt.label}</span>
                    {isSelected && (
                      <svg className="ios-menu-check" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    )}
                  </button>
                );
              })}
            </motion.div>
          </motion.div>
        </>
      )}
    </div>
  );
}
