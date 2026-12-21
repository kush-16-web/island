import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { IosMenu } from '../ui/IosMenu';
import { copyTextReliable } from '../../lib/ai-chat-client';

const CATEGORIES = [
  { id: 'currency', label: 'Currency' },
  { id: 'length', label: 'Length' },
  { id: 'weight', label: 'Weight' },
  { id: 'temp', label: 'Temp' },
  { id: 'data', label: 'Data' },
];

const FALLBACK_FX = {
  USD: 1,
  INR: 84.5,
  EUR: 0.92,
  GBP: 0.79,
  JPY: 154.2,
  AED: 3.6725,
  CAD: 1.4,
  AUD: 1.54,
  SGD: 1.34,
  CHF: 0.88,
  CNY: 7.24,
  KRW: 1395,
  SAR: 3.75,
};

const UNIT_DEFS = {
  currency: [
    { value: 'USD', label: 'USD ($)' },
    { value: 'INR', label: 'INR (₹)' },
    { value: 'EUR', label: 'EUR (€)' },
    { value: 'GBP', label: 'GBP (£)' },
    { value: 'JPY', label: 'JPY (¥)' },
    { value: 'AED', label: 'AED' },
    { value: 'CAD', label: 'CAD' },
    { value: 'AUD', label: 'AUD' },
    { value: 'SGD', label: 'SGD' },
    { value: 'CHF', label: 'CHF' },
    { value: 'CNY', label: 'CNY (¥)' },
    { value: 'KRW', label: 'KRW (₩)' },
    { value: 'SAR', label: 'SAR' },
  ],
  length: [
    { value: 'm', label: 'Meters (m)', factor: 1 },
    { value: 'km', label: 'Kilometers (km)', factor: 1000 },
    { value: 'cm', label: 'Centimeters (cm)', factor: 0.01 },
    { value: 'mm', label: 'Millimeters (mm)', factor: 0.001 },
    { value: 'mi', label: 'Miles (mi)', factor: 1609.344 },
    { value: 'yd', label: 'Yards (yd)', factor: 0.9144 },
    { value: 'ft', label: 'Feet (ft)', factor: 0.3048 },
    { value: 'in', label: 'Inches (in)', factor: 0.0254 },
  ],
  weight: [
    { value: 'kg', label: 'Kilograms (kg)', factor: 1 },
    { value: 'g', label: 'Grams (g)', factor: 0.001 },
    { value: 'mg', label: 'Milligrams (mg)', factor: 0.000001 },
    { value: 'lb', label: 'Pounds (lb)', factor: 0.45359237 },
    { value: 'oz', label: 'Ounces (oz)', factor: 0.0283495231 },
    { value: 't', label: 'Tonnes (t)', factor: 1000 },
  ],
  temp: [
    { value: 'C', label: 'Celsius (°C)' },
    { value: 'F', label: 'Fahrenheit (°F)' },
    { value: 'K', label: 'Kelvin (K)' },
  ],
  data: [
    { value: 'B', label: 'Bytes (B)', factor: 1 },
    { value: 'KB', label: 'Kilobytes (KB)', factor: 1024 },
    { value: 'MB', label: 'Megabytes (MB)', factor: 1024 ** 2 },
    { value: 'GB', label: 'Gigabytes (GB)', factor: 1024 ** 3 },
    { value: 'TB', label: 'Terabytes (TB)', factor: 1024 ** 4 },
  ],
};

const DEFAULT_PAIR = {
  currency: ['USD', 'INR'],
  length: ['km', 'mi'],
  weight: ['kg', 'lb'],
  temp: ['C', 'F'],
  data: ['GB', 'MB'],
};

function formatConverted(num, cat) {
  if (!Number.isFinite(num)) return '';
  if (cat === 'currency') {
    return Math.abs(num) >= 1000
      ? num.toLocaleString(undefined, { maximumFractionDigits: 2 })
      : num.toLocaleString(undefined, { maximumFractionDigits: 4 });
  }
  const abs = Math.abs(num);
  if (abs === 0) return '0';
  if (abs < 0.0001 || abs >= 1e9) return num.toExponential(4);
  return Number(num.toPrecision(7)).toString();
}

export default function ConverterPage({ onPickingChange }) {
  const [cat, setCat] = useState(() => {
    try { return localStorage.getItem('island:conv-cat') || 'currency'; } catch { return 'currency'; }
  });
  const [amount, setAmount] = useState(() => {
    try { return localStorage.getItem('island:conv-val') || '100'; } catch { return '100'; }
  });
  const [fromUnit, setFromUnit] = useState(() => {
    try { return localStorage.getItem('island:conv-from') || DEFAULT_PAIR[cat]?.[0] || 'USD'; } catch { return 'USD'; }
  });
  const [toUnit, setToUnit] = useState(() => {
    try { return localStorage.getItem('island:conv-to') || DEFAULT_PAIR[cat]?.[1] || 'INR'; } catch { return 'INR'; }
  });
  const [pickingSide, setPickingSide] = useState(null); // null | 'from' | 'to'
  const [copied, setCopied] = useState(false);
  const [fxRates, setFxRates] = useState(() => {
    try {
      const cached = localStorage.getItem('island:conv-fx');
      return cached ? { ...FALLBACK_FX, ...JSON.parse(cached) } : FALLBACK_FX;
    } catch {
      return FALLBACK_FX;
    }
  });
  const [fxLive, setFxLive] = useState(false);

  useEffect(() => {
    onPickingChange?.(pickingSide);
  }, [pickingSide, onPickingChange]);

  useEffect(() => {
    try {
      localStorage.setItem('island:conv-cat', cat);
      localStorage.setItem('island:conv-val', amount);
      localStorage.setItem('island:conv-from', fromUnit);
      localStorage.setItem('island:conv-to', toUnit);
    } catch {}
  }, [cat, amount, fromUnit, toUnit]);

  useEffect(() => {
    if (cat !== 'currency') return;
    let cancelled = false;
    window.island?.converter?.getRates?.('USD').then((res) => {
      if (cancelled) return;
      if (res?.ok && res.rates) {
        const merged = { ...FALLBACK_FX, ...res.rates };
        setFxRates(merged);
        setFxLive(true);
        try { localStorage.setItem('island:conv-fx', JSON.stringify(res.rates)); } catch {}
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [cat]);

  const handleCategoryChange = (nextCat) => {
    setCat(nextCat);
    setPickingSide(null);
    const [defFrom, defTo] = DEFAULT_PAIR[nextCat];
    setFromUnit(defFrom);
    setToUnit(defTo);
  };

  const units = UNIT_DEFS[cat] || UNIT_DEFS.currency;

  const convertedText = useMemo(() => {
    const val = parseFloat(String(amount).replace(/,/g, ''));
    if (!Number.isFinite(val)) return '';
    if (cat === 'currency') {
      const rFrom = fxRates[fromUnit];
      const rTo = fxRates[toUnit];
      if (!rFrom || !rTo) return '';
      return formatConverted((val / rFrom) * rTo, 'currency');
    }
    if (cat === 'temp') {
      let c = val;
      if (fromUnit === 'F') c = (val - 32) * (5 / 9);
      else if (fromUnit === 'K') c = val - 273.15;
      let out = c;
      if (toUnit === 'F') out = c * (9 / 5) + 32;
      else if (toUnit === 'K') out = c + 273.15;
      return formatConverted(out, 'temp');
    }
    const fObj = units.find((u) => u.value === fromUnit);
    const tObj = units.find((u) => u.value === toUnit);
    if (!fObj || !tObj) return '';
    return formatConverted((val * fObj.factor) / tObj.factor, cat);
  }, [amount, cat, fromUnit, toUnit, fxRates, units]);

  const handleCopy = useCallback(async () => {
    if (!convertedText) return;
    const ok = await copyTextReliable(convertedText);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    }
  }, [convertedText]);

  return (
    <div className="np-translate-page np-converter-page">
      <div className="np-tr-head">
        <div className="np-conv-cats" role="tablist" aria-label="Converter categories">
          {CATEGORIES.map((c) => {
            const active = cat === c.id;
            return (
              <button
                key={c.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`np-conv-cat-btn${active ? ' is-active' : ''}`}
                onClick={() => handleCategoryChange(c.id)}
              >
                {active && (
                  <motion.span
                    layoutId="conv-cat-pill"
                    className="np-conv-cat-pill"
                    transition={{ type: 'spring', stiffness: 500, damping: 34 }}
                  />
                )}
                <span className="np-conv-cat-lbl">{c.label}</span>
              </button>
            );
          })}
        </div>
        {cat === 'currency' && (
          <span className="np-conv-rate-tag">{fxLive ? 'Live FX' : 'Cached FX'}</span>
        )}
      </div>

      <div className="np-conv-pickers">
        <IosMenu
          open={pickingSide === 'from'}
          onOpenChange={(isOpen) => setPickingSide(isOpen ? 'from' : null)}
          value={fromUnit}
          options={units.map((u) => ({ value: u.value, label: u.label }))}
          onSelect={(val) => setFromUnit(val)}
          align="top-left"
          layoutId="conv-from-pill"
          triggerClassName="np-tr-select-pill"
          width={158}
          maxHeight={156}
          ariaLabel="From unit"
        />
        <button
          type="button"
          className="cb-tr-swap"
          onClick={() => {
            setFromUnit(toUnit);
            setToUnit(fromUnit);
          }}
          aria-label="Swap units"
        >
          ⇄
        </button>
        <IosMenu
          open={pickingSide === 'to'}
          onOpenChange={(isOpen) => setPickingSide(isOpen ? 'to' : null)}
          value={toUnit}
          options={units.map((u) => ({ value: u.value, label: u.label }))}
          onSelect={(val) => setToUnit(val)}
          align="top-left"
          layoutId="conv-to-pill"
          triggerClassName="np-tr-select-pill"
          width={158}
          maxHeight={156}
          ariaLabel="To unit"
        />
      </div>

      <div
        className="cb-tr-boxes"
        style={{ opacity: pickingSide ? 0.35 : 1, transition: 'opacity 0.16s ease' }}
        onClick={() => pickingSide && setPickingSide(null)}
      >
        <div className="cb-tr-box np-conv-box">
          <input
            type="text"
            inputMode="decimal"
            className="np-conv-input"
            placeholder="0"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9.,-]/g, ''))}
            aria-label="Amount to convert"
          />
          {amount && (
            <button
              type="button"
              className="cb-tr-clear"
              onClick={() => setAmount('')}
              aria-label="Clear amount"
            >
              ×
            </button>
          )}
        </div>

        <div className="cb-tr-box cb-tr-box--out np-conv-box">
          <div className="np-conv-output">
            {convertedText ? (
              <>
                <span className="np-conv-out-val">{convertedText}</span>
                <span className="np-conv-out-unit">{toUnit}</span>
              </>
            ) : (
              <span className="cb-tr-placeholder">Result…</span>
            )}
          </div>
          {convertedText && (
            <div className="np-tr-box-acts">
              <button
                type="button"
                className={`np-tr-ico-btn${copied ? ' is-active' : ''}`}
                onClick={handleCopy}
                title={copied ? 'Copied' : 'Copy result'}
                aria-label={copied ? 'Copied' : 'Copy result'}
              >
                {copied ? (
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                ) : (
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="9" y="9" width="13" height="13" rx="2" />
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                  </svg>
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
