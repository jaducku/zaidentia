import { t } from '@zaidentia/shared/i18n';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

export interface FilterOption {
  value: string;
  label: string;
}

/**
 * A list filter: a combo box whose panel lists the options with check boxes, so any number can be
 * picked (none picked = no filter). The choice is applied when the panel closes (click outside,
 * Escape, or the button again), so ticking several boxes runs one search, not one per box.
 *
 * Every list filters with these rather than radio-like chips.
 */
export function MultiSelect({
  label,
  options,
  selected,
  onChange,
  disabled,
  allLabel,
}: {
  label: string;
  options: FilterOption[];
  selected: string[];
  onChange: (values: string[]) => void;
  disabled?: boolean;
  /** Shown when nothing is picked (default "전체"). */
  allLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>(selected);
  const box = useRef<HTMLDivElement>(null);
  const panelId = useId();

  // Follows the applied value whenever the panel is closed (e.g. after a search).
  useEffect(() => {
    if (!open) setDraft(selected);
  }, [open, selected]);

  const close = () => {
    setOpen(false);
    const same = draft.length === selected.length && draft.every((v) => selected.includes(v));
    if (!same) onChange(options.map((o) => o.value).filter((v) => draft.includes(v)));
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  });

  const shown = open ? draft : selected;
  const summary =
    shown.length === 0 || shown.length === options.length
      ? (allLabel ?? t`전체`)
      : shown.length === 1
        ? (options.find((o) => o.value === shown[0])?.label ?? shown[0])
        : t`${options.find((o) => o.value === shown[0])?.label ?? shown[0]} 외 ${shown.length - 1}`;

  return (
    <div className="multiselect" ref={box}>
      <button
        type="button"
        className="multiselect-button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={panelId}
        disabled={disabled}
        data-active={selected.length > 0 && selected.length < options.length ? 'true' : undefined}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <span className="multiselect-label">{label}</span>
        <span className="multiselect-value">{summary}</span>
        <span aria-hidden="true" className="multiselect-caret">
          ▾
        </span>
      </button>
      {open && (
        <div
          className="multiselect-panel"
          id={panelId}
          role="listbox"
          aria-multiselectable="true"
          aria-label={label}
        >
          {options.map((o) => (
            <label key={o.value} className="multiselect-option">
              <input
                type="checkbox"
                checked={draft.includes(o.value)}
                onChange={(e) =>
                  setDraft((d) => (e.target.checked ? [...d, o.value] : d.filter((v) => v !== o.value)))
                }
              />
              {o.label}
            </label>
          ))}
          <div className="multiselect-actions">
            <button type="button" className="btn ghost" onClick={() => setDraft([])}>
              {t`모두 해제`}
            </button>
            <button type="button" className="btn" onClick={close}>
              {t`적용하기`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** A row of filters above a list (combo boxes, search box, dates). */
export function FilterBar({ children }: { children: ReactNode }) {
  return <div className="toolbar filterbar">{children}</div>;
}
