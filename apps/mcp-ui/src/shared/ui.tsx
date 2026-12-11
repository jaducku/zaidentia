import type { ReactNode } from 'react';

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
