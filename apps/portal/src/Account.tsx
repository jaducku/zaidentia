import { t } from '@zaidentia/shared/i18n';
import { ApiError, createApi, PageHead } from '@zaidentia/ui';
import { type FormEvent, useState } from 'react';
import { PasswordFields, type TotpSetup } from './Login';

const api = createApi('portal');
const errorText = (err: unknown) => (err instanceof ApiError ? err.message : (err as Error).message);

export function Account({
  loginId,
  mfaEnabled,
  mfaRequired,
  onMfaChanged,
}: {
  loginId: string | null;
  mfaEnabled: boolean;
  mfaRequired: boolean;
  onMfaChanged: () => void;
}) {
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
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead
        title={t`계정 보안`}
        description={t`포털 로그인 비밀번호와 2단계 인증(인증 앱)을 관리합니다.`}
      />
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
          {mfaRequired && mfaEnabled && (
            <p className="small muted">
              {t`휴대폰 교체 등으로 인증 앱을 다시 등록해야 하면 담당 구매 부서에 OTP 초기화를 요청하세요.`}
            </p>
          )}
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
      <TwoFactorCard enabled={mfaEnabled} required={mfaRequired} onChanged={onMfaChanged} />
    </>
  );
}

/**
 * Optional second factor: the user enrolls an authenticator app here, and (unless the
 * installation requires MFA) can turn it off again with a current code.
 */
function TwoFactorCard({
  enabled,
  required,
  onChanged,
}: {
  enabled: boolean;
  required: boolean;
  onChanged: () => void;
}) {
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [disabling, setDisabling] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setError(null);
    try {
      await action();
      setSetup(null);
      setDisabling(false);
      setCode('');
      setDone(success);
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function start() {
    setError(null);
    setDone(null);
    try {
      setSetup(await api.get<TotpSetup>('/account/totp/setup'));
    } catch (err) {
      setError(errorText(err));
    }
  }

  const codeInput = (
    <label>
      {t`인증 코드 (6자리)`}
      <input
        className="input mono"
        name="otp"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="\d{6}"
        maxLength={6}
        required
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
      />
    </label>
  );

  return (
    <div className="card card-pad" style={{ marginTop: 16 }}>
      <h2>{t`2단계 인증 (인증 앱)`}</h2>
      <p className="small muted">
        {enabled
          ? t`로그인할 때 비밀번호와 함께 인증 앱의 6자리 코드를 확인합니다.`
          : t`2단계 인증이 꺼져 있습니다. 인증 앱(Google Authenticator, Microsoft Authenticator 등)을 등록하면 비밀번호가 유출되어도 계정을 보호할 수 있습니다.`}
      </p>
      {error && <div className="notice error">{error}</div>}
      {done && <div className="notice success">{done}</div>}
      {!enabled && !setup && (
        <button type="button" className="btn primary" onClick={() => void start()}>
          {t`인증 앱 등록`}
        </button>
      )}
      {!enabled && setup && (
        <form
          className="form"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void run(
              () => api.post('/account/totp/setup', { code }),
              t`인증 앱을 등록했습니다. 다음 로그인부터 인증 코드를 확인합니다.`,
            );
          }}
        >
          <div style={{ display: 'grid', justifyItems: 'center', gap: 8 }}>
            <img src={setup.qrDataUrl} alt={t`OTP 등록용 QR 코드`} width={200} height={200} />
            <div className="small muted">{t`QR 코드를 스캔할 수 없으면 아래 키를 직접 입력하세요.`}</div>
            <div className="code" style={{ width: '100%', textAlign: 'center' }} data-testid="totp-secret">
              {setup.secret.replace(/(.{4})/g, '$1 ').trim()}
            </div>
          </div>
          {codeInput}
          <div className="row">
            <button type="submit" className="btn primary" disabled={busy || code.length !== 6}>
              {busy ? t`확인 중…` : t`등록`}
            </button>
            <button type="button" className="btn" onClick={() => setSetup(null)}>
              {t`취소`}
            </button>
          </div>
        </form>
      )}
      {enabled && !required && !disabling && (
        <button type="button" className="btn" onClick={() => setDisabling(true)}>
          {t`2단계 인증 해제`}
        </button>
      )}
      {enabled && disabling && (
        <form
          className="form"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void run(() => api.post('/account/totp/disable', { code }), t`2단계 인증을 해제했습니다.`);
          }}
        >
          <div className="small muted">{t`해제하려면 인증 앱에 표시된 현재 코드를 입력하세요.`}</div>
          {codeInput}
          <div className="row">
            <button type="submit" className="btn danger" disabled={busy || code.length !== 6}>
              {busy ? t`확인 중…` : t`해제`}
            </button>
            <button type="button" className="btn" onClick={() => setDisabling(false)}>
              {t`취소`}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
