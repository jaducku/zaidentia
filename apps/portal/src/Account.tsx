import { t } from '@zaidentia/shared/i18n';
import { ApiError, createApi, PageHead } from '@zaidentia/ui';
import { type FormEvent, useState } from 'react';
import { PasswordFields } from './Login';

const api = createApi('portal');

export function Account({ loginId, mfaEnabled }: { loginId: string | null; mfaEnabled: boolean }) {
  const [current, setCurrent] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const mismatch = confirm.length > 0 && confirm !== newPassword;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (mismatch) return;
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      await api.post('/account/password', { currentPassword: current, newPassword });
      setCurrent('');
      setNewPassword('');
      setConfirm('');
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead title={t`계정 보안`} description={t`포털 로그인 비밀번호를 변경합니다.`} />
      <div className="grid-2">
        <div className="card card-pad">
          <h2>{t`로그인 정보`}</h2>
          <table>
            <tbody>
              <tr>
                <td className="muted small" style={{ width: 130 }}>
                  {t`아이디`}
                </td>
                <td className="mono">{loginId ?? '-'}</td>
              </tr>
              <tr>
                <td className="muted small">{t`2단계 인증`}</td>
                <td>{mfaEnabled ? t`인증 앱(OTP) 사용 중` : t`미등록`}</td>
              </tr>
            </tbody>
          </table>
          <p className="small muted">
            {t`휴대폰 교체 등으로 인증 앱을 다시 등록해야 하면 담당 구매 부서에 OTP 초기화를 요청하세요.`}
          </p>
        </div>
        <form className="card card-pad" onSubmit={submit}>
          <h2>{t`비밀번호 변경`}</h2>
          {error && <div className="notice error">{error}</div>}
          {done && (
            <div className="notice success">
              {t`비밀번호를 변경했습니다. 다른 기기의 로그인은 종료되었습니다.`}
            </div>
          )}
          <div className="form">
            <input
              type="text"
              name="username"
              autoComplete="username"
              value={loginId ?? ''}
              readOnly
              hidden
            />
            <label>
              {t`현재 비밀번호`}
              <input
                className="input"
                type="password"
                autoComplete="current-password"
                required
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
              />
            </label>
            <PasswordFields
              newPassword={newPassword}
              setNewPassword={setNewPassword}
              confirm={confirm}
              setConfirm={setConfirm}
            />
            {mismatch && <div className="notice error">{t`새 비밀번호가 서로 다릅니다.`}</div>}
            <button type="submit" className="btn primary" disabled={busy || mismatch || !confirm}>
              {busy ? t`변경 중…` : t`비밀번호 변경`}
            </button>
          </div>
        </form>
      </div>
    </>
  );
}
