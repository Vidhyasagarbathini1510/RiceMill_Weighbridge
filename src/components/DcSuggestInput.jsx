import React, { useState, useMemo } from 'react';

/**
 * Text input with a styled suggestion list, replacing the browser's <datalist>
 * (which can't be styled and shows "value + grey label" rows).
 *
 * Renders an <input> plus an absolutely positioned list, so it can sit inside a
 * Bootstrap .input-group next to a search button.
 *
 * items: [{ key, value, vehicle, party, weightLabel }]
 * onChange(value) is called both while typing and when a row is picked, so the
 * page's existing "load DC on exact match" logic handles selection.
 */
export default function DcSuggestInput({
  inputRef,
  value,
  onChange,
  items = [],
  onBlur,
  onKeyDown,
  maxItems = 50,
  ...inputProps
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const filtered = useMemo(() => {
    const q = String(value || '').trim().toLowerCase();
    const list = q
      ? items.filter(it =>
          String(it.value).toLowerCase().includes(q) ||
          String(it.vehicle || '').toLowerCase().includes(q) ||
          String(it.party || '').toLowerCase().includes(q))
      : items;
    return list.slice(0, maxItems);
  }, [items, value, maxItems]);

  const show = open && filtered.length > 0;

  const pick = (it) => {
    setOpen(false);
    setActive(-1);
    onChange(String(it.value));
  };

  const handleKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive(i => Math.min(i + 1, filtered.length - 1));
      return;
    }
    if (show && e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(i => Math.max(i - 1, 0));
      return;
    }
    if (show && e.key === 'Enter' && active >= 0 && filtered[active]) {
      e.preventDefault();
      pick(filtered[active]);
      return;
    }
    if (e.key === 'Escape') {
      setOpen(false);
      setActive(-1);
    }
    if (onKeyDown) onKeyDown(e);
  };

  return (
    <>
      <input
        ref={inputRef}
        type="text"
        autoComplete="off"
        value={value}
        onChange={e => { setOpen(true); setActive(-1); onChange(e.target.value); }}
        onClick={() => setOpen(true)}
        onKeyDown={handleKeyDown}
        onBlur={(e) => { setOpen(false); setActive(-1); if (onBlur) onBlur(e); }}
        {...inputProps}
      />
      {show && (
        <ul className="dc-suggest-list" role="listbox">
          {filtered.map((it, idx) => (
            <li
              key={it.key ?? it.value}
              role="option"
              aria-selected={idx === active}
              className={`dc-suggest-item${idx === active ? ' active' : ''}`}
              // mousedown + preventDefault keeps focus in the input, so blur
              // doesn't close the list before the click registers.
              onMouseDown={(e) => { e.preventDefault(); pick(it); }}
              onMouseEnter={() => setActive(idx)}
            >
              <span className="dc-suggest-dc">{it.value}</span>
              <span className="dc-suggest-main">
                <span className="dc-suggest-vehicle">{it.vehicle || '—'}</span>
                {it.party && <span className="dc-suggest-party">{it.party}</span>}
              </span>
              {it.weightLabel && <span className="dc-suggest-weight">{it.weightLabel}</span>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
