import React, { useState, useRef, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';

/**
 * Free-text input with a dropdown arrow, replacing <input list> + <datalist>.
 * Clicking the field (or its arrow) lists every option; typing filters the
 * list. Unlike SearchableSelect, any typed text is kept, so new names that are
 * not in the master list can still be entered.
 *
 * options  - array of strings, or objects with a `name`
 * onChange - called with the new text on every keystroke and on pick
 */
export default function SuggestInput({
  value,
  onChange,
  options = [],
  className = '',
  style,
  disabled = false,
  ...inputProps
}) {
  const [open, setOpen] = useState(false);
  // false right after opening (show the full list), true once the user types
  const [typed, setTyped] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const [rect, setRect] = useState(null);

  const wrapRef = useRef(null);
  const menuRef = useRef(null);
  const keyboardNavRef = useRef(false);

  const allOptions = useMemo(() => {
    const seen = new Set();
    const list = [];
    (options || []).forEach(o => {
      const label = String(o !== null && typeof o === 'object' ? (o.name ?? o.value ?? '') : (o ?? '')).trim();
      const k = label.toLowerCase();
      if (label && !seen.has(k)) {
        seen.add(k);
        list.push(label);
      }
    });
    return list;
  }, [options]);

  const filtered = useMemo(() => {
    const q = String(value || '').trim().toLowerCase();
    if (!typed || !q) return allOptions;
    return allOptions.filter(o => o.toLowerCase().includes(q));
  }, [allOptions, value, typed]);

  const updateRect = () => {
    const el = wrapRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setRect(prev => {
      if (prev &&
          prev.left === r.left && prev.top === r.top &&
          prev.bottom === r.bottom && prev.width === r.width) {
        return prev;
      }
      return { left: r.left, top: r.top, bottom: r.bottom, width: r.width };
    });
  };

  const openMenu = () => {
    if (disabled) return;
    setTyped(false);
    setHighlight(-1);
    updateRect();
    setOpen(true);
  };

  const closeMenu = () => {
    setOpen(false);
    setHighlight(-1);
  };

  const select = (opt) => {
    closeMenu();
    if (onChange) onChange(opt);
  };

  // Reposition on scroll/resize and close on outside click
  useEffect(() => {
    if (!open) return;
    updateRect();
    const reposition = () => updateRect();
    const onDown = (e) => {
      if (wrapRef.current && wrapRef.current.contains(e.target)) return;
      if (menuRef.current && menuRef.current.contains(e.target)) return;
      closeMenu();
    };
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    document.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', reposition);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  // Keep the keyboard-highlighted row visible
  useEffect(() => {
    if (!open || !keyboardNavRef.current || !menuRef.current) return;
    keyboardNavRef.current = false;
    const el = menuRef.current.querySelector('[data-idx="' + highlight + '"]');
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  }, [highlight, open]);

  const handleKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) { openMenu(); return; }
      keyboardNavRef.current = true;
      setHighlight(h => Math.min(h + 1, filtered.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return;
      keyboardNavRef.current = true;
      setHighlight(h => Math.max(h - 1, 0));
    } else if (e.key === 'Enter') {
      if (open && highlight >= 0 && filtered[highlight]) {
        e.preventDefault();
        select(filtered[highlight]);
      }
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      if (open) closeMenu();
    }
  };

  const menuStyle = () => {
    if (!rect) return { display: 'none' };
    const spaceBelow = window.innerHeight - rect.bottom;
    const dropUp = spaceBelow < 200 && rect.top > spaceBelow;
    return dropUp
      ? { left: rect.left, width: rect.width, bottom: window.innerHeight - rect.top + 2 }
      : { left: rect.left, width: rect.width, top: rect.bottom + 2 };
  };

  return (
    <div className="ss-wrap" ref={wrapRef}>
      <input
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        className={`form-select form-select-sm ss-input ${className}`}
        style={style}
        value={value ?? ''}
        onMouseDown={() => { if (open) closeMenu(); else openMenu(); }}
        onFocus={() => { if (!open) openMenu(); }}
        onChange={(e) => {
          if (!open) { updateRect(); setOpen(true); }
          setTyped(true);
          setHighlight(-1);
          if (onChange) onChange(e.target.value);
        }}
        onBlur={() => {
          setTimeout(() => {
            if (menuRef.current && menuRef.current.contains(document.activeElement)) return;
            closeMenu();
          }, 150);
        }}
        onKeyDown={handleKeyDown}
        {...inputProps}
      />

      {open && rect && filtered.length > 0 && createPortal(
        <div className="ss-menu" ref={menuRef} style={menuStyle()}>
          {filtered.map((opt, idx) => (
            <div
              key={opt}
              data-idx={idx}
              className={
                'ss-item' +
                (idx === highlight ? ' active' : '') +
                (opt.toLowerCase() === String(value || '').trim().toLowerCase() ? ' selected' : '')
              }
              onMouseEnter={() => setHighlight(idx)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => select(opt)}
              title={opt}
            >
              {opt}
            </div>
          ))}
        </div>,
        document.body
      )}
    </div>
  );
}
