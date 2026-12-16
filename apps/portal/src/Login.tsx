import { currentLocale, t } from '@zaidentia/shared/i18n';
import { ApiError, applyLocale, createApi, LanguagePicker } from '@zaidentia/ui';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';

const api = createApi('portal');

type Step = 'credentials' | 'totp' | 'change_password' | 'setup_totp';
type Next = Exclude<Step, 'credentials'> | 'done';

export interface TotpSetup {
  secret: string;
  otpauthUri: string;
  qrDataUrl: string;
  issuer: string;
}

const errorText = (err: unknown) => (err instanceof ApiError ? err.message : (err as Error).message);

/**
 * Supplier sign-in with the portal's own ID/password, followed by whatever the server asks
 * for: an authenticator code, a forced password change, or authenticator enrollment.
 */
export function Login({ onSignedIn }: { onSignedIn: () => void }) {
  const [step, setStep] = useState<Step>('credentials');
  const [loginId, setLoginId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Resume a sign-in in progress after a page reload.
  useEffect(() => {
    api
      .get<{ next: Next; loginId: string }>('/auth/pending')
      .then((r) => {
        setLoginId(r.loginId);
        if (r.next !== 'done') setStep(r.next);
      })
      .catch(() => {});
  }, []);

  async function run(action: () => Promise<{ next: Next }>) {
    setBusy(true);
    setError(null);
    try {
      const { next } = await action();
      if (next === 'done') onSignedIn();
      else setStep(next);
    } catch (err) {
      if (err instanceof ApiError && (err.code === 'no_pending' || err.code === 'wrong_step')) {
        setStep('credentials');
      }
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const restart = () => {
    void api.post('/auth/cancel').catch(() => {});
    setError(null);
    setStep('credentials');
  };

  return (
    <div className="login">
      <div className="card">
        <div className="brand-mark">Z</div>
        <LanguagePicker
          className="lang-pick"
          value={currentLocale()}
          onChange={(locale) => {
            // Before sign-in the choice lives in this browser (cookie); the server reads it too.
            if (applyLocale(locale)) window.location.reload();
          }}
        />
        {step === 'credentials' && (
          <Credentials
            loginId={loginId}
            setLoginId={setLoginId}
            busy={busy}
            error={error}
            onSubmit={(password) => run(() => api.post('/auth/login', { loginId, password }))}
          />
        )}
        {step === 'totp' && (
          <Totp
            busy={busy}
            error={error}
            onSubmit={(code) => run(() => api.post('/auth/totp', { code }))}
            onBack={restart}
          />
        )}
        {step === 'change_password' && (
          <ChangePassword
            loginId={loginId}
            busy={busy}
            error={error}
            onSubmit={(newPassword) => run(() => api.post('/auth/change-password', { newPassword }))}
            onBack={restart}
          />
        )}
        {step === 'setup_totp' && (
          <SetupTotp
            busy={busy}
            error={error}
            onSubmit={(code) => run(() => api.post('/auth/totp/setup', { code }))}
            onBack={restart}
          />
        )}
      </div>
    </div>
  );
}

function Credentials(props: {
  loginId: string;
  setLoginId: (v: string) => void;
  busy: boolean;
  error: string | null;
  onSubmit: (password: string) => void;
}) {
  const [password, setPassword] = useState('');
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        props.onSubmit(password);
        setPassword('');
      }}
    >
      <h1>{t`협력사 포털`}</h1>
      <p className="muted" style={{ marginTop: 0 }}>
        {t`발주사에서 발급받은 아이디와 비밀번호로 로그인하세요.`}
      </p>
      {props.error && <div className="notice error">{props.error}</div>}
      <div className="form">
        <label>
          {t`아이디`}
          <input
            className="input"
            name="username"
            autoComplete="username"
            required
            value={props.loginId}
            onChange={(e) => props.setLoginId(e.target.value)}
          />
        </label>
        <label>
          {t`비밀번호`}
          <input
            className="input"
            type="password"
            name="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <button type="submit" className="btn primary" disabled={props.busy}>
          {props.busy ? t`확인 중…` : t`로그인`}
        </button>
      </div>
      <p className="small muted" style={{ marginBottom: 0 }}>
        {t`비밀번호를 잊었거나 계정이 잠겼다면 담당 구매 부서에 임시 비밀번호 발급을 요청하세요.`}
      </p>
    </form>
  );
}

function CodeForm(props: {
  title: string;
  description: ReactNode;
  busy: boolean;
  error: string | null;
  submitLabel: string;
  onSubmit: (code: string) => void;
  onBack: () => void;
  children?: ReactNode;
}) {
  const [code, setCode] = useState('');
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        props.onSubmit(code);
        setCode('');
      }}
    >
      <h1>{props.title}</h1>
      <div className="muted" style={{ marginBottom: 12 }}>
        {props.description}
      </div>
      {props.children}
      {props.error && <div className="notice error">{props.error}</div>}
      <div className="form">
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
        <button type="submit" className="btn primary" disabled={props.busy || code.length !== 6}>
          {props.busy ? t`확인 중…` : props.submitLabel}
        </button>
        <button type="button" className="btn" onClick={props.onBack}>
          {t`처음으로`}
        </button>
      </div>
    </form>
  );
}

function Totp(props: {
  busy: boolean;
  error: string | null;
  onSubmit: (c: string) => void;
  onBack: () => void;
}) {
  return (
    <CodeForm
      {...props}
      title={t`2단계 인증`}
      description={t`인증 앱(Google Authenticator, Microsoft Authenticator 등)에 표시된 6자리 코드를 입력하세요.`}
      submitLabel={t`확인`}
    />
  );
}

function SetupTotp(props: {
  busy: boolean;
  error: string | null;
  onSubmit: (c: string) => void;
  onBack: () => void;
}) {
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    api
      .get<TotpSetup>('/auth/totp/setup')
      .then(setSetup)
      .catch((err) => setLoadError(errorText(err)));
  }, []);
  return (
    <CodeForm
      {...props}
      error={props.error ?? loadError}
      title={t`OTP 등록`}
      description={t`계정 보호를 위해 인증 앱을 등록합니다. 앱에서 QR 코드를 스캔한 뒤 표시된 6자리 코드를 입력하세요.`}
      submitLabel={t`등록하고 계속`}
    >
      {setup && (
        <div style={{ display: 'grid', justifyItems: 'center', gap: 8, marginBottom: 12 }}>
          <img src={setup.qrDataUrl} alt={t`OTP 등록용 QR 코드`} width={200} height={200} />
          <div className="small muted">{t`QR 코드를 스캔할 수 없으면 아래 키를 직접 입력하세요.`}</div>
          <div className="code" style={{ width: '100%', textAlign: 'center' }} data-testid="totp-secret">
            {setup.secret.replace(/(.{4})/g, '$1 ').trim()}
          </div>
        </div>
      )}
    </CodeForm>
  );
}

export function PasswordFields(props: {
  newPassword: string;
  setNewPassword: (v: string) => void;
  confirm: string;
  setConfirm: (v: string) => void;
}) {
  return (
    <>
      <label>
        {t`새 비밀번호`}
        <input
          className="input"
          type="password"
          name="new-password"
          autoComplete="new-password"
          required
          value={props.newPassword}
          onChange={(e) => props.setNewPassword(e.target.value)}
        />
      </label>
      <label>
        {t`새 비밀번호 확인`}
        <input
          className="input"
          type="password"
          name="confirm-password"
          autoComplete="new-password"
          required
          value={props.confirm}
          onChange={(e) => props.setConfirm(e.target.value)}
        />
      </label>
      <div className="small muted">
        {t`12자 이상, 영문 대문자·소문자·숫자·특수문자 중 3종류 이상. 아이디나 최근 사용한 비밀번호는 쓸 수 없습니다.`}
      </div>
    </>
  );
}

function ChangePassword(props: {
  loginId: string;
  busy: boolean;
  error: string | null;
  onSubmit: (p: string) => void;
  onBack: () => void;
}) {
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const mismatch = confirm.length > 0 && confirm !== newPassword;
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (!mismatch) props.onSubmit(newPassword);
      }}
    >
      <h1>{t`비밀번호 변경`}</h1>
      <p className="muted" style={{ marginTop: 0 }}>
        {t`임시 비밀번호로 로그인했습니다. 계속하려면 새 비밀번호를 설정하세요.`}
      </p>
      {props.error && <div className="notice error">{props.error}</div>}
      <div className="form">
        <input type="text" name="username" autoComplete="username" value={props.loginId} readOnly hidden />
        <PasswordFields
          newPassword={newPassword}
          setNewPassword={setNewPassword}
          confirm={confirm}
          setConfirm={setConfirm}
        />
        {mismatch && <div className="notice error">{t`새 비밀번호가 서로 다릅니다.`}</div>}
        <button type="submit" className="btn primary" disabled={props.busy || mismatch || !confirm}>
          {props.busy ? t`저장 중…` : t`변경하고 계속`}
        </button>
        <button type="button" className="btn" onClick={props.onBack}>
          {t`처음으로`}
        </button>
      </div>
    </form>
  );
}
