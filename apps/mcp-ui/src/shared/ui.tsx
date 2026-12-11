import { type ReactNode, useState } from 'react';

export function Badge({
  tone,
  children,
}: {
  tone: 'ok' | 'warn' | 'bad' | 'info' | 'neutral';
  children: ReactNode;
}) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <div>{children ?? <span className="muted">-</span>}</div>
    </div>
  );
}

export function Pager({
  page,
  pageSize,
  total,
  onPage,
  busy,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (p: number) => void;
  busy?: boolean;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="pager">
      <span>
        총 {total.toLocaleString('ko-KR')}건 · {page}/{pages} 페이지
      </span>
      <div className="btns">
        <button type="button" className="btn" disabled={busy || page <= 1} onClick={() => onPage(page - 1)}>
          이전
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy || page >= pages}
          onClick={() => onPage(page + 1)}
        >
          다음
        </button>
      </div>
    </div>
  );
}

export function Loading() {
  return <div className="skeleton" role="status" aria-busy="true" aria-label="불러오는 중" />;
}

export function formatDate(iso: string | null | undefined) {
  if (!iso) return '-';
  return new Date(iso).toLocaleDateString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit' });
}

/** Inline confirmation for decisions that need a reason (recorded in the audit log). */
export function ReasonConfirm({
  title,
  actionLabel,
  busy,
  danger,
  onConfirm,
  onCancel,
}: {
  title: string;
  actionLabel: string;
  busy?: boolean;
  danger?: boolean;
  onConfirm: (reason: string) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState('');
  return (
    <form
      className="confirm"
      onSubmit={async (e) => {
        e.preventDefault();
        await onConfirm(reason.trim());
      }}
    >
      <strong>{title}</strong>
      <span className="muted">사유는 감사 로그에 기록됩니다.</span>
      <textarea
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="사유 (2자 이상)"
        required
        minLength={2}
      />
      <div className="row">
        <button
          type="submit"
          className={`btn ${danger ? 'danger' : 'primary'}`}
          disabled={busy || reason.trim().length < 2}
        >
          {actionLabel}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          취소
        </button>
      </div>
    </form>
  );
}

export function fmtQty(n: number) {
  return n.toLocaleString('ko-KR', { maximumFractionDigits: 6 });
}
