import { useEffect, useRef, useState } from 'react';
import './apple-dropdown.css';

export default function AppleDropdown({ value, options, onChange, width = 210 }) {
  const [open, setOpen] = useState(false);
  const selectedOpt = options.find((o) => o.id === value) || options[0];
  const dropdownRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const handleClickOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const handleEsc = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  return (
    <div className="apple-dd" ref={dropdownRef} style={{ width }}>
      <button
        type="button"
        className={`apple-dd__btn${open ? ' is-open' : ''}`}
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="apple-dd__label">{selectedOpt?.label || value}</span>
        <svg
          className={`apple-dd__chevron${open ? ' is-open' : ''}`}
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {open && (
        <div className="apple-dd__menu" role="listbox">
          {options.map((opt) => {
            const isSelected = opt.id === value;
            return (
              <button
                key={opt.id}
                type="button"
                className={`apple-dd__item${isSelected ? ' is-selected' : ''}`}
                onClick={() => {
                  onChange?.(opt.id);
                  setOpen(false);
                }}
                role="option"
                aria-selected={isSelected}
              >
                <span className="apple-dd__item-label">{opt.label}</span>
                {isSelected && (
                  <svg
                    className="apple-dd__check"
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
