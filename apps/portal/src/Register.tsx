import { currentLocale, intlLocale, t } from '@zaidentia/shared/i18n';
import { ApiError, applyLocale, createApi, LanguagePicker } from '@zaidentia/ui';
import { type FormEvent, useEffect, useState } from 'react';

const api = createApi('portal');

interface InvitationInfo {
  companyName: string;
  bizRegNo: string | null;
  bizRegNoFixed: boolean;
  ceoName: string | null;
  address: string | null;
  contactName: string;
  email: string;
  expiresAt: string;
  message: string | null;
}

const errorText = (err: unknown) => (err instanceof ApiError ? err.message : (err as Error).message);

/**
 * Self-registration from an invitation link: the invitee enters the company's basic details
 * and creates its own portal account, then signs in to complete the application.
 */
export function Register({ onDone }: { onDone: () => void }) {
  // Read once: the address bar is cleaned after sign-up, which must not reset the page.
  const [token] = useState(() => new URLSearchParams(window.location.search).get('token') ?? '');
  const [info, setInfo] = useState<InvitationInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [f, setF] = useState({
    companyName: '',
    bizRegNo: '',
    ceoName: '',
    address: '',
    phone: '',
    website: '',
    name: '',
    title: '',
    userPhone: '',
    loginId: '',
    password: '',
    password2: '',
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));

  useEffect(() => {
    if (!token) {
      setLoadError(t`초대 링크가 올바르지 않습니다. 받은 메일의 링크를 다시 확인하세요.`);
      return;
    }
    api
      .get<InvitationInfo>(`/onboarding/invitation?token=${encodeURIComponent(token)}`)
      .then((r) => {
        setInfo(r);
        setF((x) => ({
          ...x,
          companyName: r.companyName,
          bizRegNo: r.bizRegNo ?? '',
          ceoName: r.ceoName ?? '',
          address: r.address ?? '',
          name: r.contactName,
          loginId: r.email,
        }));
      })
      .catch((err) => setLoadError(errorText(err)));
  }, [token]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (f.password !== f.password2) {
      setError(t`비밀번호 확인이 일치하지 않습니다.`);
      return;
    }
    setBusy(true);
    setError(null);
    const opt = (v: string) => (v.trim() ? v.trim() : undefined);
    try {
      const r = await api.post<{ loginId: string }>('/onboarding/register', {
        token,
        company: {
          name: f.companyName.trim(),
          bizRegNo: f.bizRegNo.trim(),
          ceoName: f.ceoName.trim(),
          address: opt(f.address),
          phone: opt(f.phone),
          website: opt(f.website),
        },
        user: {
          name: f.name.trim(),
          title: opt(f.title),
          phone: opt(f.userPhone),
          loginId: f.loginId.trim(),
          password: f.password,
        },
      });
      setDone(r.loginId);
      window.history.replaceState(null, '', '/portal/');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <div className="card" style={{ maxWidth: 560 }}>
        <div className="brand-mark">Z</div>
        <LanguagePicker
          className="lang-pick"
          value={currentLocale()}
          onChange={(locale) => {
            // Before sign-in the choice lives in this browser (cookie); the server reads it too.
            if (applyLocale(locale)) window.location.reload();
          }}
        />
        <h1>{t`협력사 등록`}</h1>
        {loadError && <div className="notice error">{loadError}</div>}
        {done && (
          <>
            <div className="notice success">
              {(() => {
                // One sentence around the highlighted login id: split at the value's marker.
                const [before, after] =
                  t`가입이 완료되었습니다. 아이디 ${'\u0001'}로 로그인한 뒤 등록 신청서와 서류를 제출해 주세요.`.split(
                    '\u0001',
                  );
                return (
                  <>
                    {before}
                    <strong>{done}</strong>
                    {after}
                  </>
                );
              })()}
            </div>
            <button type="button" className="btn primary" onClick={onDone}>
              {t`로그인하러 가기`}
            </button>
          </>
        )}
        {info && !done && (
          <form onSubmit={submit}>
            <p className="muted" style={{ marginTop: 0 }}>
              {t`${info.contactName}님, ${info.companyName}의 협력사 등록 초대를 받으셨습니다. 회사 기본 정보와 포털 계정을 만든 뒤, 로그인해서 등록 신청서를 완성해 주세요. (링크 유효기간 ${new Date(info.expiresAt).toLocaleDateString(intlLocale())}까지)`}
            </p>
            {info.message && <div className="notice">{info.message}</div>}
            {error && <div className="notice error">{error}</div>}
            <h2>{t`회사 정보`}</h2>
            <div className="form" style={{ gridTemplateColumns: '1fr 1fr' }}>
              <label style={{ gridColumn: '1 / -1' }}>
                {t`상호 (법인명)`}
                <input className="input" required value={f.companyName} onChange={set('companyName')} />
              </label>
              <label>
                {t`사업자등록번호`}
                <input
                  className="input mono"
                  required
                  placeholder="000-00-00000"
                  value={f.bizRegNo}
                  readOnly={info.bizRegNoFixed}
                  onChange={set('bizRegNo')}
                />
              </label>
              <label>
                {t`대표자`}
                <input className="input" required value={f.ceoName} onChange={set('ceoName')} />
              </label>
              <label style={{ gridColumn: '1 / -1' }}>
                {t`주소`}
                <input className="input" value={f.address} onChange={set('address')} />
              </label>
              <label>
                {t`대표 전화`}
                <input className="input" value={f.phone} onChange={set('phone')} />
              </label>
              <label>
                {t`웹사이트`}
                <input className="input" placeholder="https://" value={f.website} onChange={set('website')} />
              </label>
            </div>
            <h2 style={{ marginTop: 18 }}>{t`담당자 계정`}</h2>
            <div className="form" style={{ gridTemplateColumns: '1fr 1fr' }}>
              <label>
                {t`이름`}
                <input className="input" required value={f.name} onChange={set('name')} />
              </label>
              <label>
                {t`직책`}
                <input className="input" value={f.title} onChange={set('title')} />
              </label>
              <label>
                {t`이메일 (초대받은 주소)`}
                <input className="input" value={info.email} readOnly />
              </label>
              <label>
                {t`휴대전화`}
                <input className="input" value={f.userPhone} onChange={set('userPhone')} />
              </label>
              <label style={{ gridColumn: '1 / -1' }}>
                {t`로그인 아이디`}
                <input
                  className="input"
                  required
                  minLength={4}
                  autoComplete="username"
                  value={f.loginId}
                  onChange={set('loginId')}
                />
              </label>
              <label>
                {t`비밀번호`}
                <input
                  className="input"
                  type="password"
                  required
                  minLength={12}
                  autoComplete="new-password"
                  value={f.password}
                  onChange={set('password')}
                />
              </label>
              <label>
                {t`비밀번호 확인`}
                <input
                  className="input"
                  type="password"
                  required
                  autoComplete="new-password"
                  value={f.password2}
                  onChange={set('password2')}
                />
              </label>
            </div>
            <p className="small muted">
              {t`비밀번호는 12자 이상으로, 영문 대·소문자·숫자·특수문자 중 3종류 이상을 섞어 주세요. 로그인 후 계정 보안에서 인증 앱(OTP)을 등록해 2단계 인증을 켤 수 있습니다.`}
            </p>
            <button type="submit" className="btn primary" disabled={busy} style={{ width: '100%' }}>
              {t`가입하기`}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
