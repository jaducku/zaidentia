import { t, tx } from '@zaidentia/shared/i18n';
import {
  DOC_STATUS_LABELS,
  type DocStatus,
  EXPIRING_DOC_TYPES,
  REQUIRED_ONBOARDING_DOCS,
  SUPPLIER_DOC_TYPE_LABELS,
  SUPPLIER_DOC_TYPES,
  type SupplierDocType,
} from '@zaidentia/shared/labels';
import { ApiError, Badge, fmtDateTime } from '@zaidentia/ui';
import { type FormEvent, useRef, useState } from 'react';

export interface PortalDoc {
  id: string;
  docType: SupplierDocType;
  docTypeLabel: string;
  title: string | null;
  certNo: string | null;
  issuer: string | null;
  issuedOn: string | null;
  expiresOn: string | null;
  daysToExpiry: number | null;
  expiry: 'none' | 'ok' | 'expiring' | 'expired';
  status: DocStatus;
  reviewNote: string | null;
  file: { id: string; name: string; size: number };
  uploadedAt: string;
}

const TONE: Record<DocStatus, 'ok' | 'warn' | 'bad' | 'info' | 'neutral'> = {
  submitted: 'info',
  verified: 'ok',
  rejected: 'bad',
  superseded: 'neutral',
};

async function upload(form: FormData): Promise<PortalDoc> {
  const res = await fetch('/portal/api/documents', {
    method: 'POST',
    credentials: 'same-origin',
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new ApiError(res.status, data.error ?? 'error', data.message ?? t`업로드 실패 (${res.status})`);
  return data as PortalDoc;
}

/** Document list with upload/renew. Used by the application page and the documents page. */
export function DocumentPanel({
  docs,
  onChanged,
  readOnly,
  highlightRequired,
}: {
  docs: PortalDoc[];
  onChanged: () => void;
  readOnly?: boolean;
  highlightRequired?: boolean;
}) {
  const [form, setForm] = useState<{ docType: SupplierDocType; replacesId?: string } | null>(null);
  const missing = REQUIRED_ONBOARDING_DOCS.filter(
    (type) => !docs.some((d) => d.docType === type && d.status !== 'rejected'),
  );
  return (
    <div className="card" style={{ overflow: 'auto' }}>
      <div className="card-pad" style={{ paddingBottom: 8 }}>
        <div className="row">
          <h2 style={{ margin: 0 }}>{t`제출 서류`}</h2>
          <span className="spacer" />
          {!readOnly && !form && (
            <button
              type="button"
              className="btn sm primary"
              onClick={() => setForm({ docType: missing[0] ?? 'iso9001' })}
            >
              {t`서류 올리기`}
            </button>
          )}
        </div>
        {highlightRequired && missing.length > 0 && (
          <p className="small" style={{ marginBottom: 0 }}>
            {t`필수 서류: ${missing.map((type) => SUPPLIER_DOC_TYPE_LABELS[type]).join(', ')}`}
          </p>
        )}
      </div>
      {form && (
        <UploadForm
          initial={form}
          onCancel={() => setForm(null)}
          onUploaded={() => {
            setForm(null);
            onChanged();
          }}
        />
      )}
      <table>
        <thead>
          <tr>
            <th>{t`서류`}</th>
            <th>{t`상태`}</th>
            <th>{t`만료일`}</th>
            <th>{t`파일`}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {docs.map((d) => (
            <tr key={d.id}>
              <td>
                <strong>{d.docTypeLabel}</strong>
                <div className="small muted">
                  {[d.title, d.certNo, d.issuer].filter(Boolean).join(' · ') || fmtDateTime(d.uploadedAt)}
                </div>
                {d.reviewNote && (
                  <div
                    className="small"
                    style={{ color: d.status === 'rejected' ? 'var(--bad-fg)' : undefined }}
                  >
                    {t`검토 의견: ${d.reviewNote}`}
                  </div>
                )}
              </td>
              <td>
                <Badge tone={TONE[d.status]}>{DOC_STATUS_LABELS[d.status]}</Badge>
              </td>
              <td className="small">
                {d.expiresOn ? (
                  <>
                    <span className="mono">{d.expiresOn}</span>{' '}
                    {d.expiry === 'expired' ? (
                      <Badge tone="bad">{t`만료`}</Badge>
                    ) : d.expiry === 'expiring' ? (
                      <Badge tone="warn">D-{d.daysToExpiry}</Badge>
                    ) : null}
                  </>
                ) : (
                  '-'
                )}
              </td>
              <td className="small">
                <a href={`/portal/api/documents/${d.id}/file`} target="_blank" rel="noopener">
                  {d.file.name}
                </a>
              </td>
              <td>
                {!readOnly && (
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => setForm({ docType: d.docType, replacesId: d.id })}
                  >
                    {d.status === 'rejected' ? t`다시 올리기` : tx('action')`갱신`}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!docs.length && <div className="empty">{t`아직 올린 서류가 없습니다.`}</div>}
    </div>
  );
}

function UploadForm({
  initial,
  onCancel,
  onUploaded,
}: {
  initial: { docType: SupplierDocType; replacesId?: string };
  onCancel: () => void;
  onUploaded: () => void;
}) {
  const [docType, setDocType] = useState<SupplierDocType>(initial.docType);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const needsExpiry = EXPIRING_DOC_TYPES.includes(docType);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    // Fields first, file last: the server reads metadata before streaming the file.
    const body = new FormData();
    for (const [k, v] of fd.entries())
      if (k !== 'file' && typeof v === 'string' && v.trim()) body.append(k, v.trim());
    if (initial.replacesId && docType === initial.docType) body.append('replacesId', initial.replacesId);
    const file = fileRef.current?.files?.[0];
    if (!file) {
      setError(t`파일을 선택하세요.`);
      return;
    }
    body.append('file', file);
    setBusy(true);
    setError(null);
    try {
      await upload(body);
      onUploaded();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card-pad" style={{ borderTop: '1px solid var(--line)' }} onSubmit={submit}>
      {error && <div className="notice error">{error}</div>}
      <div className="form" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
        <label>
          {t`서류 종류`}
          <select
            className="input"
            name="docType"
            value={docType}
            disabled={Boolean(initial.replacesId)}
            onChange={(e) => setDocType(e.target.value as SupplierDocType)}
          >
            {SUPPLIER_DOC_TYPES.map((type) => (
              <option key={type} value={type}>
                {SUPPLIER_DOC_TYPE_LABELS[type]}
              </option>
            ))}
          </select>
          {initial.replacesId && <input type="hidden" name="docType" value={docType} />}
        </label>
        <label>
          {t`서류명/비고`}
          <input className="input" name="title" maxLength={200} />
        </label>
        <label>
          {t`인증·증서 번호`}
          <input className="input" name="certNo" maxLength={100} />
        </label>
        <label>
          {t`발급 기관`}
          <input className="input" name="issuer" maxLength={200} />
        </label>
        <label>
          {t`발급일`}
          <input className="input" type="date" name="issuedOn" />
        </label>
        <label>
          {needsExpiry ? t`만료일 (필수)` : t`만료일`}
          <input className="input" type="date" name="expiresOn" required={needsExpiry} />
        </label>
        <label style={{ gridColumn: '1 / -1' }}>
          {t`파일 (PDF, PNG, JPG)`}
          <input ref={fileRef} className="input" type="file" accept=".pdf,.png,.jpg,.jpeg" required />
        </label>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <span className="spacer" />
        <button type="button" className="btn" onClick={onCancel}>
          {tx('action')`취소`}
        </button>
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? t`올리는 중…` : t`올리기`}
        </button>
      </div>
    </form>
  );
}
