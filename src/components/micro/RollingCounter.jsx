import { AnimatePresence, motion } from 'framer-motion';

/**
 * RollingCounter — React Bits-inspired smooth rolling-digit odometer.
 * Renders each character; numeric digits animate vertically on change.
 */
export default function RollingCounter({
  value = '0',
  fontSize = 14,
  fontWeight = 700,
  color = '#ffffff',
  className = '',
}) {
  const str = String(value ?? '');
  const h = Math.round(fontSize * 1.25);

  return (
    <span
      className={`np-rolling-counter ${className}`.trim()}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        fontSize,
        fontWeight,
        color,
        lineHeight: `${h}px`,
        fontVariantNumeric: 'tabular-nums',
      }}
    >
      {Array.from(str).map((ch, idx) => {
        const isDigit = ch >= '0' && ch <= '9';
        if (!isDigit) {
          return (
            <span key={`sep-${idx}`} style={{ display: 'inline-block', padding: '0 0.5px' }}>
              {ch}
            </span>
          );
        }
        return (
          <span
            key={`slot-${idx}`}
            style={{
              position: 'relative',
              display: 'inline-block',
              height: h,
              width: '0.64em',
              overflow: 'hidden',
              textAlign: 'center',
            }}
          >
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={`${idx}-${ch}`}
                initial={{ y: -h * 0.75, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: h * 0.75, opacity: 0 }}
                transition={{ type: 'spring', stiffness: 420, damping: 32, mass: 0.7 }}
                style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {ch}
              </motion.span>
            </AnimatePresence>
          </span>
        );
      })}
    </span>
  );
}
