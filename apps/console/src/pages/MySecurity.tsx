import { t } from '@zaidentia/shared/i18n';
import { useLoad } from '@zaidentia/ui';
import { errorText } from '../App';
import { api } from '../api';
import { Notice, PageHeader, ToneBadge } from '../components/app';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';

interface MySecurity {
  /** null: the IdP could not tell (no IdP administration configured). */
  otpEnrolled: boolean | null;
  setupUrl: string | null;
  manageUrl: string | null;
}

/**
 * Sign-in security: users sign in with their organization account (email) and may add an
 * authenticator app as a second factor. Enrollment runs at the IdP.
 */
export function MySecurityPage() {
  const { data, error } = useLoad(() => api.get<MySecurity>('/me/security'));
  const status = new URLSearchParams(window.location.search).get('kc_action_status');
  return (
    <>
      <PageHeader
        title={t`로그인 보안`}
        description={t`조직 계정(이메일)으로 로그인합니다. 인증 앱을 등록하면 로그인할 때 6자리 코드를 한 번 더 확인합니다(2단계 인증, 선택).`}
      />
      {error && <Notice tone="error">{errorText(error)}</Notice>}
      {status === 'success' && <Notice tone="success">{t`인증 앱을 등록했습니다.`}</Notice>}
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {t`2단계 인증 (인증 앱)`}
            {data &&
              (data.otpEnrolled === true ? (
                <ToneBadge tone="ok">{t`사용 중`}</ToneBadge>
              ) : data.otpEnrolled === false ? (
                <ToneBadge tone="warn">{t`미등록`}</ToneBadge>
              ) : (
                <ToneBadge>{t`확인 불가`}</ToneBadge>
              ))}
          </CardTitle>
          <CardDescription>
            {data?.otpEnrolled
              ? t`로그인할 때 비밀번호와 함께 인증 앱의 코드를 확인합니다. 휴대폰을 바꿨거나 인증 앱을 해제하려면 계정 관리에서 변경하세요.`
              : t`Google Authenticator, Microsoft Authenticator 같은 인증 앱을 등록하면 비밀번호가 유출되어도 계정을 보호할 수 있습니다.`}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {data?.setupUrl && !data.otpEnrolled && (
            <Button asChild>
              <a href={data.setupUrl}>{t`인증 앱 등록`}</a>
            </Button>
          )}
          {data?.manageUrl && (
            <Button asChild variant="outline">
              <a href={data.manageUrl} target="_blank" rel="noreferrer">
                {t`계정 관리 열기`}
              </a>
            </Button>
          )}
          {data && !data.setupUrl && (
            <p className="text-muted-foreground text-sm">
              {t`인증 앱은 조직의 로그인(SSO) 서비스에서 등록합니다. 방법은 관리자에게 문의하세요.`}
            </p>
          )}
        </CardContent>
      </Card>
    </>
  );
}
