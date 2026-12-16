import { t } from '@zaidentia/shared/i18n';
import { APPLICATION_STATUS_LABELS, type ApplicationStatus } from '@zaidentia/shared/labels';
import { ApiError, Badge, createApi, PageHead, useLoad } from '@zaidentia/ui';
import { useEffect, useState } from 'react';
import { DocumentPanel, type PortalDoc } from './Documents';

const api = createApi('portal');

interface Application {
  id: string;
  code: string;
  status: ApplicationStatus;
  supplier: { status: string; statusLabel: string };
  company: {
    name: string;
    bizRegNo: string;
    ceoName: string | null;
    address: string | null;
    phone: string | null;
    email: string | null;
    website: string | null;
  };
  categories: Array<{ id: string; code: string; name: string }>;
  bank: { bankName: string | null; accountHolder: string | null; accountNoMasked: string | null };
  introduction: string | null;
  documents: PortalDoc[];
  checklist: Array<{ key: string; label: string; ok: boolean }>;
  decisionReason: string | null;
  submitCount: number;
}
interface Category {
  id: string;
  code: string;
  name: string;
  parentId: string | null;
}

const TONE: Record<ApplicationStatus, 'ok' | 'warn' | 'bad' | 'info' | 'neutral'> = {
  draft: 'neutral',
  submitted: 'info',
  returned: 'warn',
  approved: 'ok',
  rejected: 'bad',
};

const errorText = (err: unknown) => (err instanceof ApiError ? err.message : (err as Error).message);

/** The supplier's onboarding application: company details, categories, bank account, documents. */
export function ApplicationPage({ onStatusChange }: { onStatusChange: () => void }) {
  const app = useLoad(() => api.get<{ application: Application | null }>('/application'));
  const cats = useLoad(() => api.get<Category[]>('/reference/categories'));
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const a = app.data?.application;
  const editable = a?.status === 'draft' || a?.status === 'returned';

  const [company, setCompany] = useState<Application['company'] | null>(null);
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [bank, setBank] = useState({ bankName: '', accountHolder: '', accountNo: '' });
  const [intro, setIntro] = useState('');
  useEffect(() => {
    if (!a) return;
    setCompany(a.company);
    setCategoryIds(a.categories.map((c) => c.id));
    setBank({ bankName: a.bank.bankName ?? '', accountHolder: a.bank.accountHolder ?? '', accountNo: '' });
    setIntro(a.introduction ?? '');
  }, [a]);

  if (app.loading && !app.data) return null;
  if (app.error) return <div className="notice error">{app.error}</div>;
  if (!a)
    return (
      <>
        <PageHead title={t`등록 신청`} />
        <div className="empty">{t`등록 신청서가 없습니다. 발주사 구매 담당자에게 문의하세요.`}</div>
      </>
    );

  async function save(): Promise<boolean> {
    if (!company) return false;
    setBusy(true);
    setError(null);
    setNotice(null);
    const blank = (v: string | null) => (v?.trim() ? v.trim() : null);
    try {
      const next = await api.patch<Application>('/application', {
        company: {
          name: company.name.trim(),
          ceoName: (company.ceoName ?? '').trim(),
          address: blank(company.address),
          phone: blank(company.phone),
          email: blank(company.email),
          website: blank(company.website),
        },
        categoryIds,
        ...(bank.accountNo.trim()
          ? {
              bank: {
                bankName: bank.bankName.trim(),
                accountHolder: bank.accountHolder.trim(),
                accountNo: bank.accountNo.trim(),
              },
            }
          : {}),
        introduction: intro.trim() || null,
      });
      app.setData({ application: next });
      setNotice(t`저장했습니다.`);
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (!(await save())) return;
    setBusy(true);
    try {
      const next = await api.post<Application>('/application/submit');
      app.setData({ application: next });
      setNotice(t`제출했습니다. 발주사 담당자가 심사한 뒤 결과를 메일로 알려 드립니다.`);
      onStatusChange();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const toggleCat = (id: string) =>
    setCategoryIds((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]));
  const setC = (k: keyof Application['company']) => (e: { target: { value: string } }) =>
    setCompany((c) => (c ? { ...c, [k]: e.target.value } : c));
  const banner: Record<ApplicationStatus, string> = {
    draft: t`아래 항목을 모두 채우고 서류를 올린 뒤 제출하세요.`,
    submitted: t`제출한 신청서를 발주사가 심사하고 있습니다. 심사 중에는 수정할 수 없습니다.`,
    returned: t`보완 요청을 받았습니다. 아래 의견을 확인해 수정한 뒤 다시 제출하세요.`,
    approved: t`협력사 등록이 승인되었습니다.`,
    rejected: t`등록 신청이 반려되었습니다.`,
  };

  return (
    <>
      <PageHead
        title={t`협력사 등록 신청`}
        description={`${a.code} · ${a.submitCount ? t`${a.submitCount}회 제출` : t`미제출`}`}
        actions={<Badge tone={TONE[a.status]}>{APPLICATION_STATUS_LABELS[a.status]}</Badge>}
      />
      <div className={`notice ${a.status === 'returned' || a.status === 'rejected' ? 'error' : ''}`}>
        {banner[a.status]}
        {a.decisionReason &&
          (a.status === 'returned' || a.status === 'rejected' || a.status === 'approved') && (
            <div style={{ marginTop: 4 }}>
              <strong>{t`심사 의견:`}</strong> {a.decisionReason}
            </div>
          )}
      </div>
      {error && <div className="notice error">{error}</div>}
      {notice && <div className="notice success">{notice}</div>}

      <div className="card card-pad" style={{ marginBottom: 14 }}>
        <h2>{t`제출 전 확인`}</h2>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          {a.checklist
            .filter((c) => c.key !== 'docs_verified')
            .map((c) => (
              <li key={c.key} className={c.ok ? '' : 'muted'}>
                {c.ok ? '✓' : '○'} {c.label}
              </li>
            ))}
        </ul>
      </div>

      {company && (
        <div className="grid-2">
          <div className="card card-pad">
            <h2>{t`회사 정보`}</h2>
            <fieldset disabled={!editable} style={{ border: 0, padding: 0, margin: 0 }}>
              <div className="form">
                <label>
                  {t`상호`}
                  <input className="input" value={company.name} onChange={setC('name')} />
                </label>
                <label>
                  {t`사업자등록번호`}
                  <input className="input mono" value={company.bizRegNo} readOnly />
                </label>
                <label>
                  {t`대표자`}
                  <input className="input" value={company.ceoName ?? ''} onChange={setC('ceoName')} />
                </label>
                <label>
                  {t`주소`}
                  <input className="input" value={company.address ?? ''} onChange={setC('address')} />
                </label>
                <label>
                  {t`대표 전화`}
                  <input className="input" value={company.phone ?? ''} onChange={setC('phone')} />
                </label>
                <label>
                  {t`대표 이메일`}
                  <input
                    className="input"
                    type="email"
                    value={company.email ?? ''}
                    onChange={setC('email')}
                  />
                </label>
                <label>
                  {t`웹사이트`}
                  <input
                    className="input"
                    placeholder="https://"
                    value={company.website ?? ''}
                    onChange={setC('website')}
                  />
                </label>
              </div>
            </fieldset>
          </div>
          <div className="card card-pad">
            <h2>{t`대금 지급 계좌`}</h2>
            <fieldset disabled={!editable} style={{ border: 0, padding: 0, margin: 0 }}>
              <div className="form">
                <label>
                  {t`은행`}
                  <input
                    className="input"
                    value={bank.bankName}
                    onChange={(e) => setBank((b) => ({ ...b, bankName: e.target.value }))}
                  />
                </label>
                <label>
                  {t`예금주`}
                  <input
                    className="input"
                    value={bank.accountHolder}
                    onChange={(e) => setBank((b) => ({ ...b, accountHolder: e.target.value }))}
                  />
                </label>
                <label>
                  {t`계좌번호`}
                  {a.bank.accountNoMasked ? t` (등록됨: ${a.bank.accountNoMasked} — 바꿀 때만 입력)` : ''}
                  <input
                    className="input mono"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder={t`숫자와 하이픈`}
                    value={bank.accountNo}
                    onChange={(e) => setBank((b) => ({ ...b, accountNo: e.target.value }))}
                  />
                </label>
              </div>
            </fieldset>
            <p className="small muted">{t`계좌번호는 암호화해 보관하며, 통장 사본과 대조해 확인합니다.`}</p>
            <h2 style={{ marginTop: 18 }}>{t`회사 소개`}</h2>
            <textarea
              className="input"
              rows={4}
              disabled={!editable}
              placeholder={t`주요 생산품, 설비, 생산능력, 주요 거래처 등`}
              value={intro}
              onChange={(e) => setIntro(e.target.value)}
            />
          </div>
          <div className="card card-pad" style={{ gridColumn: '1 / -1' }}>
            <h2>{t`공급 가능 품목군`}</h2>
            <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
              {(cats.data ?? []).map((c) => (
                <label
                  key={c.id}
                  className="small"
                  style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}
                >
                  <input
                    type="checkbox"
                    disabled={!editable}
                    checked={categoryIds.includes(c.id)}
                    onChange={() => toggleCat(c.id)}
                  />
                  {c.name} <span className="muted mono">{c.code}</span>
                </label>
              ))}
            </div>
          </div>
        </div>
      )}

      <div style={{ marginTop: 14 }}>
        <DocumentPanel
          docs={a.documents}
          readOnly={a.status === 'submitted' || a.status === 'rejected'}
          highlightRequired={editable}
          onChanged={() => void app.reload()}
        />
      </div>

      {editable && (
        <div className="row" style={{ marginTop: 14 }}>
          <span className="spacer" />
          <button type="button" className="btn" disabled={busy} onClick={() => void save()}>
            {t`임시 저장`}
          </button>
          <button type="button" className="btn primary" disabled={busy} onClick={() => void submit()}>
            {a.status === 'returned' ? t`보완 후 다시 제출` : t`심사 요청 제출`}
          </button>
        </div>
      )}
    </>
  );
}
