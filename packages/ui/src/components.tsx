import { intlLocale, LOCALE_NAMES, LOCALES, type Locale, t } from '@zaidentia/shared/i18n';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';

export function Badge({
  tone = 'neutral',
  children,
}: {
  tone?: 'ok' | 'warn' | 'bad' | 'info' | 'neutral';
  children: ReactNode;
}) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

export function PageHead({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="row">{actions}</div>}
    </div>
  );
}

export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const backdrop = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Escape closes for keyboard users; a click on the backdrop is the mouse shortcut.
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    const el = backdrop.current;
    const onDown = (e: MouseEvent) => e.target === el && onClose();
    window.addEventListener('keydown', onKey);
    el?.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      el?.removeEventListener('mousedown', onDown);
    };
  }, [onClose]);
  return (
    <div className="dialog-backdrop" ref={backdrop}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      className="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  );
}

/** Minimal data loader: { data, error, loading, reload }. Re-runs when `deps` change. */
export function useLoad<T>(loader: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setData(await loaderRef.current());
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  const key = JSON.stringify(deps);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` is the caller's dependency list
  useEffect(() => {
    void reload();
  }, [reload, key]);
  return { data, error, loading, reload, setData };
}

export function fmtDateTime(value: string | null | undefined) {
  if (!value) return '-';
  return new Date(value).toLocaleString(intlLocale(), { dateStyle: 'short', timeStyle: 'short' });
}

const readPath = (base: string) => window.location.pathname.slice(base.length).replace(/^\/?/, '/');

/** Tiny history-API router for a SPA mounted under `/<app>/`. */
export function usePath(base: string): [string, (to: string) => void] {
  const [path, setPath] = useState(() => readPath(base));
  useEffect(() => {
    const onPop = () => setPath(readPath(base));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [base]);
  const go = (to: string) => {
    window.history.pushState(null, '', `${base}${to.replace(/^\//, '')}`);
    setPath(to);
  };
  return [path, go];
}

/** Language picker (ADR-0027). Each language is shown in its own name. */
export function LanguagePicker({
  value,
  onChange,
  disabled,
  className,
}: {
  value: Locale;
  onChange: (locale: Locale) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <select
      className={className}
      aria-label={t`언어`}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as Locale)}
    >
      {LOCALES.map((code) => (
        <option key={code} value={code} lang={code}>
          {LOCALE_NAMES[code]}
        </option>
      ))}
    </select>
  );
}

/**
 * Whether the server asked, at the sign-in that just happened, to remind the user that no
 * second factor (authenticator app) is enrolled. MFA is optional, so this comes after every
 * sign-in until one is. The one-shot cookie is cleared once read; `dismiss` hides the reminder.
 */
export function useMfaNotice(app: 'console' | 'portal', autoHideMs = 15_000): [boolean, () => void] {
  const name = `zsrm_${app}_mfa_notice`;
  const [show, setShow] = useState(() =>
    typeof document === 'undefined' ? false : document.cookie.split(/;\s*/).includes(`${name}=1`),
  );
  useEffect(() => {
    if (!show) return;
    // biome-ignore lint/suspicious/noDocumentCookie: a fixed one-shot flag; Cookie Store API is not in every supported browser.
    document.cookie = `${name}=; Max-Age=0; Path=/${app}`;
    const timer = window.setTimeout(() => setShow(false), autoHideMs);
    return () => window.clearTimeout(timer);
  }, [show, name, app, autoHideMs]);
  return [show, useCallback(() => setShow(false), [])];
}
